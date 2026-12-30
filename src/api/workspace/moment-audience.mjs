import { audienceMembers, departmentPaths } from '../../shared/moment-audience.mjs'
import { hasAccess } from '../../shared/permissions.mjs'
import { contactStructure } from './chat-contacts.mjs'
import { friendships } from './chat-friends.mjs'
import { check } from './workspace-rules.mjs'

// Scoped posts use the legacy private flag so older readers always fail closed.
export const momentAudienceTable = `
  CREATE TABLE IF NOT EXISTS moment_audience (
    post bigint REFERENCES moments(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK(kind IN ('default','department','friend')),
    target bigint NOT NULL, PRIMARY KEY(post,kind,target)
  );`

// A contact book is editable. Never grant access to old posts by adding a new contact.
export const momentGroupTables = `
  CREATE TABLE IF NOT EXISTS moment_group_readers (
    post bigint REFERENCES moments(id) ON DELETE CASCADE,
    member integer NOT NULL, group_id text NOT NULL, PRIMARY KEY(post,member,group_id)
  );
  CREATE TABLE IF NOT EXISTS moment_preferences (
    member integer PRIMARY KEY, data text NOT NULL
  );`

export const momentHistoryTable = `
  CREATE TABLE IF NOT EXISTS moment_history_limits (
    member integer PRIMARY KEY, visible_days integer NOT NULL CHECK(visible_days IN (3,30,180))
  );`

export function* query(sql, ...params) {
  return yield { sql, params }
}

function* contactGroups(user, members, active, postgres) {
  const projects = postgres ? 'SELECT id FROM projects' :
    "SELECT value->>'id' FROM json_each((SELECT data FROM workspace WHERE key='projects'))"
  const books = yield* query(`SELECT project,data FROM chat_contacts
    WHERE member=$1 AND project IN (${projects}) ORDER BY project`, user.id)
  const byId = new Map(members.filter(m => active.has(m.id) && m.id !== user.id).map(m => [m.id, m]))
  const groups = []
  for (const { project, data } of books) {
    if (!hasAccess(user, project)) continue
    for (const group of JSON.parse(data)) {
      const ids = group.members.filter(id => byId.has(id) && hasAccess(byId.get(id), project))
      groups.push({ project, id: group.id, name: group.name, members: ids })
    }
  }
  return groups
}

export function* audienceDirectory(user, members, peers, postgres, input) {
  const actor = user.id
  const full = ['audience', 'create', 'visibility', 'delete'].includes(input.action)
  const [catalog] = yield* query(postgres ? 'SELECT data FROM department_catalog' :
    "SELECT data FROM workspace WHERE key='departmentCatalog'")
  const rows = yield* query(`SELECT member,profile->>'department' AS department FROM accounts
    WHERE NOT disabled${full ? '' : ' AND member=$1'}`, ...full ? [] : [actor])
  const active = full ? new Set(rows.map(row => row.member).filter(id => peers.has(id))) : peers
  const structure = contactStructure(catalog?.data, rows, active)
  const path = departmentPaths(structure)(actor)
  const links = yield* friendships(actor, active)
  const friends = links.filter(link => link.state === 'accepted').map(link => link.member)
  const groups = input.action === 'audience' || input.groups?.length
    ? yield* contactGroups(user, members, active, postgres) : []
  return { ...structure, friends, groups, root: path[2] ?? path[1] ?? path[0] ?? 0 }
}

function preference({ visibility, friends, departments, groups }) {
  return visibility === 'custom' ? { visibility, friends, departments, groups } : { visibility }
}

export function* lastAudience(actor) {
  const [saved] = yield* query('SELECT data FROM moment_preferences WHERE member=$1', actor)
  if (saved) return JSON.parse(saved.data)
  // Upgrade an existing account without losing its previous private selection.
  const posts = yield* query('SELECT id,author,visibility FROM moments WHERE author=$1 ORDER BY id DESC LIMIT 1', actor)
  yield* loadAudiences(posts, actor)
  // The former team-wide default was not necessarily an explicit choice.
  return posts.length && posts[0].visibility !== 'team' ? preference(posts[0]) : undefined
}

export function* loadAudiences(posts, actor) {
  const byId = new Map(posts.filter(p => p.visibility === 'private').map(p => [p.id, p]))
  if (!byId.size) return
  const ids = [...byId.keys()]
  const filter = 'WHERE post IN (' + ids.map((_, i) => '$' + (i + 1)) + ')'
  const rows = yield* query(`SELECT post,kind,target FROM moment_audience ${filter} ORDER BY target`, ...ids)
  for (const { post, kind, target } of rows) {
    const item = byId.get(post)
    item.visibility = kind === 'default' ? 'default' : 'custom'
    if (item.author !== actor) continue
    if (kind === 'default') item.root = target
    else {
      item.friends ??= []
      item.departments ??= []
      item[kind === 'friend' ? 'friends' : 'departments'].push(target)
    }
  }
  const groups = yield* query(`SELECT DISTINCT post,group_id FROM moment_group_readers ${filter} ORDER BY group_id`, ...ids)
  for (const { post, group_id } of groups) {
    const item = byId.get(post)
    item.visibility = 'custom'
    if (item.author !== actor) continue
    item.friends ??= []
    item.departments ??= []
    item.groups ??= []
    item.groups.push(group_id)
  }
}

export function notifyReaders(input, scope, directory, actor, peers) {
  if (scope.visibility === 'private') return
  const readers = scope.visibility === 'team' ? peers : audienceMembers({ ...directory, root: scope.root }, scope, actor)
  for (const member of readers) if (member !== actor && peers.has(member)) input.audience.add(member)
}

function* insertTargets(table, post, targets) {
  for (let i = 0; i < targets.length; i += 200) {
    const batch = targets.slice(i, i + 200)
    const values = batch.map((_, n) => `($1,$${2*n+2},$${2*n+3})`)
    yield* query('INSERT INTO ' + table + ' VALUES ' + values.join(','), post, ...batch.flat())
  }
}

export function* saveAudience(input, post, directory, actor, peers) {
  const { visibility, friends, departments, groups } = input
  const targets = []
  post.visibility = visibility
  if (visibility === 'default') {
    check(input.root === undefined || input.root === directory.root, '所属部门已变更，请重新确认可见范围', 409)
    post.root = directory.root
    targets.push(['default', directory.root])
  } else if (visibility === 'custom') {
    const available = new Set(directory.friends)
    const ids = new Set(directory.departments.map(item => item.id))
    check(friends.every(id => available.has(id)) && departments.every(id => ids.has(id)),
      '所选好友或部门已变更，请重新选择', 409)
    post.friends = friends
    post.departments = departments
    for (const friend of friends) targets.push(['friend', friend])
    for (const department of departments) targets.push(['department', department])
    if (groups.length) {
      const byId = new Map(directory.groups.map(group => [group.id, group]))
      const readers = []
      for (const id of groups) {
        const group = byId.get(id)
        check(group?.members.length, '联系人分组已失效或没有可见成员，请重新选择', 409)
        for (const member of group.members) readers.push([member, id])
      }
      post.groups = groups
      yield* insertTargets('moment_group_readers(post,member,group_id)', post.id, readers)
    }
  }
  yield* insertTargets('moment_audience(post,kind,target)', post.id, targets)
  if (input.action === 'create') {
    yield* query(`INSERT INTO moment_preferences(member,data) VALUES ($1,$2)
      ON CONFLICT(member) DO UPDATE SET data=excluded.data`, actor, JSON.stringify(preference(post)))
  }
  notifyReaders(input, post, directory, actor, peers)
}

// Author access and the existing common-project check apply before any audience rule.
export function visibilityFilter(directory, actor, ids, postgres) {
  const list = key => postgres ? `SELECT unnest($${key}::bigint[])` : `SELECT value FROM json_each($${key})`
  const arrays = [ids, departmentPaths(directory)(actor), directory.friends]
  const params = [actor, ...arrays.map(values => postgres ? values : JSON.stringify(values)), Date.now()]
  const scope = list(2)
  // No limit row means full history. A narrower post audience still applies within the window.
  const visible = `(p.author=$1 OR (p.author IN (${scope})
    AND NOT EXISTS (SELECT 1 FROM moment_history_limits h WHERE h.member=p.author
      AND p.created < CAST($5 AS bigint) - CAST(h.visible_days AS bigint) * 86400000)
    AND (p.visibility='team' OR EXISTS (
    SELECT 1 FROM moment_group_readers g WHERE g.post=p.id AND g.member=$1
    ) OR EXISTS (
    SELECT 1 FROM moment_audience v WHERE v.post=p.id AND (
      (v.kind IN ('default','department') AND v.target IN (${list(3)})) OR
      ((v.kind='default' OR (v.kind='friend' AND v.target=$1)) AND p.author IN (${list(4)}))
    )))))`
  return { params, scope, visible }
}
