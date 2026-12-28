import { isDeepStrictEqual } from 'node:util'
import { isAdmin } from '../../shared/permissions.mjs'
import { projectTree } from '../../shared/project-tree.mjs'

// Identifiers are fixed by the importer, never supplied as CLI arguments.
function table(name, fields, rows, order, start) {
  const columns = fields.split(' ')
  return {
    name, rows, columns, order: order || columns[0], start,
    select: columns.map((column) => '"' + column + '"').join(','),
  }
}

async function insert(tx, source, records) {
  const params = []
  const groups = records.map((row) => '(' + source.columns.map((key) => {
    params.push(row[key])
    return '$' + params.length
  }).join(',') + ')')
  await tx.query(`INSERT INTO ${source.name}(${source.select}) VALUES ${groups.join(',')}`, params)
}

async function compare(tx, source, records) {
  const saved = await tx.all('FETCH FORWARD ' + records.length + ' FROM verification')
  if (!isDeepStrictEqual(saved, records)) {
    throw Error('PostgreSQL: ' + source.name + ' 内容核对失败')
  }
}

async function scan(tx, source, importing) {
  const batch = []
  let count = 0
  if (!importing) {
    await tx.query(`DECLARE verification NO SCROLL CURSOR FOR
      SELECT ${source.select} FROM ${source.name} ORDER BY ${source.order}`)
  }
  const consume = importing ? insert : compare
  for (const row of source.rows(importing)) {
    const record = {}
    for (const key of source.columns) {
      const value = row[key]
      record[key] = value instanceof Uint8Array ? Buffer.from(value) : value
    }
    count++
    batch.push(record)
    if (batch.length >= (source.name === 'attachments' ? 1 : 200)) {
      await consume(tx, source, batch)
      batch.length = 0
    }
  }
  if (batch.length) await consume(tx, source, batch)
  if (!importing) {
    if (await tx.one('FETCH NEXT FROM verification')) {
      throw Error('PostgreSQL: ' + source.name + ' 行数不符')
    }
    await tx.query('CLOSE verification')
  } else if (source.start) {
    const { next } = await tx.one(`SELECT COALESCE(max(id),0)::bigint+1 AS next FROM ${source.name}`)
    const restart = Math.max(next, source.start)
    if (!Number.isSafeInteger(restart)) throw Error('PostgreSQL: ID 超出安全范围')
    await tx.query(`ALTER TABLE ${source.name} ALTER COLUMN id RESTART WITH ${restart}`)
  }
  return count
}

export function directorySources(sqlite) {
  const get = (key) => JSON.parse(sqlite.prepare('SELECT data FROM workspace WHERE key=?').get(key).data)
  const members = get('members')
  const projects = get('projects')
  const accounts = sqlite.prepare('SELECT count(*) AS n FROM accounts').get().n
  if (!accounts || accounts !== members.length || !Array.isArray(projects) ||
      (!projects.length && !members.some(isAdmin)) ||
      members.some((m) => !Array.isArray(m.projects))) {
    throw Error('PostgreSQL: 只允许导入已初始化且账号完整的 SQLite 团队库')
  }
  const tree = projectTree(projects)
  if (tree.length !== projects.length) {
    throw Error('PostgreSQL: 项目层级无效')
  }
  return [
    // Parents may have newer IDs than their children. Insert parent-first across
    // batch boundaries, but compare in the same ID order as the SQL cursor.
    table('projects', 'id name parentId', (importing) => {
      const rows = importing ? tree.map(({ project }) => project) : projects
      return rows.map((p) => ({ ...p, parentId: p.parentId ?? null }))
    }, 'id', 1),
    table('members', 'id name role workspace', () =>
      members.map((m) => ({ ...m, workspace: m.workspace === true })), 'id', 100001),
    table('member_projects', 'member project position', () =>
      members.flatMap(({ id, projects }) => projects.map((project, position) => ({ member: id, project, position }))),
      'member,position'),
    table('accounts', 'member login salt hash', () => sqlite.prepare('SELECT * FROM accounts ORDER BY member').iterate()),
    table('invites', 'id digest project role expires', () => sqlite.prepare('SELECT * FROM invites ORDER BY id').iterate(), 'id', 1),
    table('seen', 'member time', () => sqlite.prepare('SELECT * FROM seen ORDER BY member').iterate()),
  ]
}

export async function transfer(db, sources, importing) {
  return (importing ? db.write : db.read)(async (tx) => {
    if (importing) {
      await tx.query('SELECT pg_advisory_xact_lock(1936286324, 2)')
      const tables = [...sources.map((s) => s.name), 'sessions']
      await tx.query('LOCK TABLE ' + tables.join(',') + ' IN ACCESS EXCLUSIVE MODE')
      for (const name of tables) {
        if (await tx.one('SELECT 1 FROM ' + name + ' LIMIT 1')) {
          throw Error('PostgreSQL: 目标非空，拒绝覆盖或合并')
        }
      }
      for (const source of sources) await scan(tx, source, true)
    }
    const counts = {}
    for (const source of sources) counts[source.name] = await scan(tx, source, false)
    return counts
  })
}

export { table }
