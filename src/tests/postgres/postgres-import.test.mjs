import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readdir } from 'node:fs/promises'
import { fixtureStore } from '../fixtures/store.mjs'
import { startService } from '../../api/service.mjs'
import { openPostgres } from '../../api/postgres/connection.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'
import { avatarPng, png } from '../fixtures/attachment-png.mjs'

function request(service) {
  let cookie
  return async (path, body, headers) => {
    const file = Buffer.isBuffer(body)
    const res = await fetch(service.url + '/team/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie: cookie || '',
        'content-type': file ? 'application/octet-stream' : 'application/json',
        'x-sib-filename': 'transfer.log',
        ...headers,
      },
      body: file ? body : JSON.stringify(body),
    })
    assert.ok(res.ok, path + ': ' + res.status)
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie
    return res.headers.get('content-type')?.includes('application/json') ? res.json() : res.text()
  }
}

test('collaboration data survives team import, re-login and undo after retest', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const base = join(root, 'collaboration.sqlite')
  const filename = base + '.team'
  const owner = { login: 'owner', password: 'isolated-import-test', project: '移动端', name: '管理员' }
  const viewer = { login: 'viewer', password: 'isolated-viewer-test', name: '测试员' }
  const evidence = 'step-evidence/1/1/1/1/1/' + 'b'.repeat(32)
  const log = Buffer.from('打开登录页：空白')
  const targets = (rev) => [{ id: 1, rev }, { id: 2, rev }]
  delete process.env.SIB_SETUP_KEY
  delete process.env.SIB_ATTACHMENT_ROOT
  const source = await startService({ filename: base, port: 0 })
  let actor, expected, views, profile, departments
  try {
    const call = request(source)
    const change = (input) => call('changes', { project: 1, ...input })
    actor = (await call('auth/register', owner)).member
    const { result: version } = await change({ kind: 'version', action: 'save', rev: 0, name: 'v3.0' })
    const { id: role } = await call('admin/roles', { actor, action: 'create', name: '发布审核员',
      parentId: '测试工程师', permissions: { comment: 'none' } })
    const { code } = await call('admin/invites', { project: 1, role })
    const { member } = await request(source)('auth/register', { ...viewer, code })
    profile = await call('auth/profile', { actor, id: member, rev: 0,
      fields: { department: '研发', position: '测试', email: 'work@example.org', phone: '', bio: '' } })
    const root = await call('admin/departments', { actor, action: 'create', rev: 0, name: '技术中心' })
    departments = (await call('admin/departments', { actor, action: 'create', rev: root.rev,
      name: '研发', parentId: root.id, managerId: member })).items
    await call('auth/avatar', { actor, id: member, base: null, png: avatarPng })
    await change({ kind: 'testLibrary', action: 'access', member, access: 'none', rev: 0 })
    await change({ kind: 'testLibrary', action: 'save', fields: {
      code: 'T1', title: '首次登录', module: '认证', precondition: '', notes: '', maintainer: actor,
      caseType: '功能测试', automated: false, importance: 0, steps: [{ description: '打开登录页', expected: '正常显示' }],
    } })
    await change({ kind: 'testPlan', action: 'create', name: '发版检查', details: {
      category: '发布测试', targetVersion: 0, owner: actor, state: '进行中',
      startDate: '', dueDate: '', actualEnd: '', summary: '',
    } })
    await change({ kind: 'testLibrary', action: 'plan', planId: 1, rev: 1, items: [{ id: 1, version: 1 }] })
    const execute = { kind: 'testPlan', action: 'execute', planId: 1, caseId: 1 }
    await change({ ...execute, rev: 2, result: 4, stepResults: [{ result: 4, actual: '空白' }] })
    await call(evidence, log)
    await change({ ...execute, rev: 3, result: 0 })
    await change({ ...execute, rev: 4, result: 1 })
    for (const title of ['登录空白', '登录页面空白']) {
      await change({ kind: 'create', fields: { title, testLink: { planId: 1, caseId: 1, run: 1 } } })
    }
    await change({ kind: 'duplicate', action: 'merge', targets: targets(1) })
    const view = { page: '测试计划', planId: 1, q: '登录', filters: { version }, mode: '列表', sort: 'updated',
      asc: false, hidden: [], compact: false, size: 20 }
    for (const scope of ['personal', 'team']) {
      views = await call('shared-views', { actor, project: 1, scope, rev: 0, action: 'create', name: '回归', view })
    }
    await call('shared-views', { actor, project: 0, scope: 'home', action: 'home', home: 'today', rev: 0 })
    await call('admin/user-status', { actor, id: member, disabled: true })
    expected = await call('workspace')
  } finally {
    await source.close()
  }

  const migrate = (importing = false) => migrateTeam({ filename, url, importing })
  const damaged = new DatabaseSync(filename)
  try {
    async function rejectChange(sql, expectedError) {
      damaged.exec(sql)
      await assert.rejects(migrate(true), expectedError)
    }
    await rejectChange("UPDATE workspace SET data='[]' WHERE key='roleCatalog'", /角色配置/)
    damaged.prepare("UPDATE workspace SET data=? WHERE key='roleCatalog'").run(JSON.stringify(expected.roleCatalog))
    await rejectChange(`UPDATE workspace SET data=json_set(data,'$.items[0].parentId',2) WHERE key='departmentCatalog'`, /部门配置/)
    damaged.prepare("UPDATE workspace SET data=? WHERE key='departmentCatalog'").run(JSON.stringify({ rev: 2, items: departments }))
    await rejectChange("UPDATE issues SET extra=json_remove(extra,'$.duplicateSources') WHERE id=2", /归并/)
    damaged.prepare("UPDATE issues SET extra=json_set(extra,'$.duplicateSources',json('[1]')) WHERE id=2").run()
    await rejectChange('UPDATE step_evidence SET run=2', /执行历史/)
    damaged.prepare('UPDATE step_evidence SET run=1').run()
    await rejectChange('UPDATE step_evidence SET data=zeroblob(size)', /步骤附件内容/)
    damaged.prepare('UPDATE step_evidence SET data=?').run(log)
    await rejectChange("UPDATE shared_views SET payload='{}' WHERE project=0", /账号偏好/)
    damaged.prepare('UPDATE shared_views SET payload=? WHERE project=0').run(JSON.stringify({ home: 'today' }))
  } finally {
    damaged.close()
  }
  const counts = await migrate(true)
  assert.equal(counts.step_evidence, 1)
  assert.equal(counts.shared_views, 3)
  assert.deepEqual(await migrate(), counts)
  const target = await startService({ filename: ':memory:', port: 0, teamPostgresUrl: url })
  try {
    const call = request(target)
    const other = request(target)
    await call('auth/login', owner)
    const account = (await call('admin/users')).find((row) => row.login === viewer.login)
    assert.equal(account.disabled, true)
    await assert.rejects(other('auth/login', viewer), /403/)
    await call('admin/user-status', { actor, id: account.id, disabled: false })
    const { member } = await other('auth/login', viewer)
    assert.deepEqual((await other('auth/profile?id=' + member)).profile, profile)
    assert.deepEqual((await call('admin/departments')).items, departments)
    const version = expected.members.find((m) => m.id === member).avatar
    assert.equal(await other('avatars/' + member + '/' + version), Buffer.from(avatarPng, 'base64').toString())
    const mine = { 'x-sib-actor': String(actor) }
    const theirs = { 'x-sib-actor': String(member) }
    assert.deepEqual(await call('workspace'), expected)
    assert.equal(expected.projects[0].testPlans[0].details.targetVersion, 0)
    assert.equal(await call(evidence), log.toString())
    await assert.rejects(other('test-library?project=1'), /403/)
    assert.deepEqual(await call('shared-views?project=1', undefined, mine), views)
    assert.equal((await call('shared-views?project=0', undefined, mine)).home.home, 'today')
    const shared = await other('shared-views?project=1', undefined, theirs)
    assert.deepEqual(shared.team, views.team)
    assert.deepEqual(shared.personal.views, [])
    await call('changes', { kind: 'duplicate', project: 1, action: 'undo', targets: targets(2) })
    const { issues } = await call('workspace')
    assert.ok(issues.every((issue) => !issue.duplicateOf && !issue.duplicateSources && issue.testLink.run === 1))
  } finally {
    await target.close()
  }
})

test('a team can migrate before the administrator creates the first project', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const base = join(root, 'setup.sqlite')
  const owner = { login: 'owner', password: 'setup-import-test', name: '管理员' }
  delete process.env.SIB_SETUP_KEY
  const source = await startService({ filename: base, port: 0 })
  try {
    await request(source)('auth/register', { ...owner, project: '   ' })
  } finally {
    await source.close()
  }
  const counts = await migrateTeam({ filename: base + '.team', url, importing: true })
  assert.equal(counts.projects, 0)
  const target = await startService({ filename: ':memory:', port: 0, teamPostgresUrl: url })
  try {
    const admin = request(target)
    await admin('auth/login', owner)
    assert.deepEqual((await admin('workspace')).projects, [])
    assert.equal((await admin('changes', { kind: 'project', name: '迁移后创建' })).result, 1)
  } finally {
    await target.close()
  }
})

test('PostgreSQL preserves current output through import, verification and native uploads', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const base = join(root, 'output.sqlite')
  const filename = base + '.team'
  const owner = { login: 'owner', password: 'output-import-test', project: '项目', name: '成员' }
  const path = 'issues/1/attachments'
  const image = { 'x-sib-filename': 'wave.png' }
  const chart = { ...image, 'x-sib-attachment-kind': 'current-output' }
  delete process.env.SIB_SETUP_KEY
  delete process.env.SIB_ATTACHMENT_ROOT
  const source = await startService({ filename: base, port: 0 })
  let expected
  try {
    const call = request(source)
    await call('auth/register', owner)
    await call('changes', { kind: 'create', project: 1, fields: { title: '电流异常' } })
    expected = [await call(path, png, image), await call(path, png, chart)]
  } finally {
    await source.close()
  }
  await migrateTeam({ filename, url, importing: true })
  const db = await openPostgres(url)
  try {
    await db.write((tx) => tx.query("UPDATE attachments SET kind='general' WHERE id=2"))
    await assert.rejects(migrateTeam({ filename, url }), /attachments/)
    await db.write((tx) => tx.query("UPDATE attachments SET kind='current-output' WHERE id=2"))
    await migrateTeam({ filename, url })
  } finally {
    await db.close()
  }
  const target = await startService({ filename: ':memory:', port: 0, teamPostgresUrl: url })
  try {
    const call = request(target)
    await call('auth/login', owner)
    assert.deepEqual((await call(path)).attachments, expected)
    const added = await call(path, png, chart)
    assert.equal(added.kind, 'current-output')
    assert.deepEqual((await call(path)).attachments, [...expected, added])
  } finally {
    await target.close()
  }
})

test('offline import verifies content, retains ids and rejects merges, broken files and demo data', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const base = join(root, 'source.sqlite')
  const filename = base + '.team'
  const transfer = (importing) => migrateTeam({ filename, url, importing })
  const owner = { login: 'owner', password: 'offline-migration-test', project: '初始', name: '成员甲' }
  const create = { kind: 'create', project: 1, fields: { title: 'imported', tags: [1, 2, 1] } }
  const file = 'issues/1/attachments'
  delete process.env.SIB_SETUP_KEY
  process.env.SIB_ATTACHMENT_ROOT = join(root, 'assets')
  const source = await startService({ filename: base, port: 0 })
  let expected, pending
  try {
    const call = request(source)
    await call('auth/register', owner)
    const invite = { role: '开发工程师', project: 1 }
    const { code } = await call('admin/invites', invite)
    const { member } = await request(source)('auth/register', { ...owner, code, name: '成员乙', login: 'second' })
    await call('admin/member', { id: member, role: invite.role, projects: [1],
      issueRules: { 1: { comment: 'related', priority: 'assigned', upload: 'none' } } })
    pending = await call('admin/invites', { ...invite, name: '成员丙', login: 'third' })
    const { result: parentId } = await call('changes', { kind: 'project', name: '上级' })
    await call('changes', { kind: 'rename', project: 1, name: owner.project, parentId })
    await call('changes', { kind: 'testPlan', project: 1, action: 'create', name: '迁移计划' })
    await call('changes', create)
    await call('changes', { kind: 'comment', targets: [{ id: 1 }], text: 'note' })
    await call('changes', { kind: 'edit', targets: [{ id: 1, rev: 1 }], fields: { state: 1 } })
    await call('changes', { kind: 'seen' })
    await call(file, Buffer.from('source bytes'))
    expected = await call('workspace')
  } finally {
    await source.close()
  }
  fixtureStore(base, 1).close()
  await assert.rejects(migrateTeam({ filename: base, url, importing: true }))
  const correct = process.env.SIB_ATTACHMENT_ROOT
  process.env.SIB_ATTACHMENT_ROOT = join(root, 'wrong')
  await assert.rejects(transfer(true))
  process.env.SIB_ATTACHMENT_ROOT = correct
  const counts = await transfer(true)
  assert.equal(counts.members, 2)
  assert.equal(counts.issue_history, 4)
  assert.equal(counts.attachments, 1)
  assert.deepEqual(await transfer(false), counts)
  await assert.rejects(transfer(true), /非空/)
  const db = await openPostgres(url)
  try {
    assert.equal((await db.read((tx) => tx.one('SELECT count(*) AS n FROM sessions'))).n, 0)
    await db.write((tx) => tx.query('UPDATE projects SET "parentId"=NULL WHERE id=1'))
    await assert.rejects(transfer(false), /projects/)
    await db.write((tx) => tx.query('UPDATE projects SET "parentId"=2 WHERE id=1'))
    await db.write((tx) => tx.query("UPDATE issues SET title='changed'"))
    await assert.rejects(transfer(false), /issues/)
    await db.write((tx) => tx.query("UPDATE issues SET title='imported'"))
  } finally {
    await db.close()
  }
  const sqlite = new DatabaseSync(filename, { readOnly: true })
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM sessions').get().n, 2)
  sqlite.close()

  const target = await startService({ filename: ':memory:', port: 0, teamPostgresUrl: url })
  try {
    const call = request(target)
    await call('auth/login', owner)
    assert.deepEqual(await call('workspace'), expected)
    assert.equal(await call(file + '/1'), 'source bytes')
    assert.equal((await call(file, Buffer.from('new'))).id, 2)
    assert.equal(await call(file + '/2'), 'new')
    const control = await openPostgres(url)
    try {
      const { namespace } = await control.read((tx) => tx.one('SELECT namespace FROM settings'))
      const directory = join(correct, namespace)
      const before = await readdir(directory)
      assert.equal(before.length, 1)
      await control.write((tx) => tx.query('ALTER TABLE attachments ADD CONSTRAINT deny_new CHECK (id<=2)'))
      await assert.rejects(call(file, Buffer.from('must rollback')), /500/)
      assert.deepEqual(await readdir(directory), before)
      assert.equal((await call(file)).attachments.length, 2)
    } finally {
      await control.close()
    }
    assert.equal((await call('changes', create)).result, 2)
    const preview = await request(target)('auth/invite', { code: pending.code })
    assert.deepEqual(preview.preset, { name: '成员丙', login: 'third' })
    const registration = { password: owner.password, code: pending.code }
    assert.equal((await request(target)('auth/register', registration)).member, 100003)
  } finally {
    await target.close()
  }
})

test('legacy SQLite JSON and BLOB migrate on a private copy, preserving explicit nulls and order', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'legacy.sqlite.team')
  delete process.env.SIB_SETUP_KEY
  delete process.env.SIB_ATTACHMENT_ROOT
  const source = await startService({ filename: join(root, 'legacy.sqlite'), port: 0 })
  let original
  try {
    const call = request(source)
    await call('auth/register', { login: 'legacy', password: 'legacy-password', project: '项目', name: '成员' })
    await call('changes', { kind: 'create', project: 1, fields: { title: '旧库' } })
    await call('issues/1/attachments', Buffer.from('blob'))
    original = (await call('workspace')).issues[0]
  } finally {
    await source.close()
  }
  original.title = 'nul\0text'
  original.created = 1234.5
  original.history.push({ user: 100001, time: 42.5, text: 'nul\0text', action: null, custom: true })
  original.extraFlag = { enabled: true }
  const legacy = new DatabaseSync(filename)
  legacy.exec(`
    ALTER TABLE attachments DROP COLUMN kind;
    DROP TABLE issue_history;
    DROP TABLE issue_followers;
    DROP TABLE issue_tags;
    DROP TABLE issues;
    CREATE TABLE issues(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
    PRAGMA user_version=0;
  `)
  legacy.prepare('INSERT INTO issues VALUES (?,?)').run(1, JSON.stringify(original))
  legacy.close()
  const counts = await migrateTeam({ filename, url, importing: true })
  assert.deepEqual(await migrateTeam({ filename, url }), counts)
  const check = new DatabaseSync(filename, { readOnly: true })
  assert.equal(check.prepare('PRAGMA user_version').get().user_version, 0)
  assert.equal(check.prepare('SELECT data FROM issues').get().data, JSON.stringify(original))
  check.close()

  const store = await openTeamPostgres(url)
  try {
    const row = await store.accounts.byLogin('legacy')
    await store.accounts.login(row, { previous: '', digest: 'sample', expires: Date.now() + 60000 })
    const snapshot = () => store.snapshot(null, 'sample').then((data) => data.issues[0])
    assert.deepEqual(await snapshot(), original)
    await store.mutate({ kind: 'comment', targets: [{ id: 1 }], actor: row.member, text: 'new' }, 'sample')
    const updated = await snapshot()
    assert.deepEqual(updated.history.slice(0, -1), original.history)
    assert.equal(updated.history.at(-1).text, 'new')
    const bytes = await store.attachments.download({ issue: 1, id: 1, session: 'sample' })
    assert.equal(bytes.data.toString(), 'blob')
    assert.equal((await store.attachments.list({ issue: 1, session: 'sample' })).files[0].kind, 'general')
    const second = await store.mutate({
      kind: 'create', project: 1, actor: row.member, fields: { title: 'constraint target' },
    }, 'sample')
    const db = await openPostgres(url)
    try {
      await db.write((tx) => tx.query('ALTER TABLE issues ADD CONSTRAINT reject_batch CHECK (id<>2 OR priority<>0)'))
      const version = await store.eventTransport.version()
      await assert.rejects(store.mutate({
        kind: 'edit', actor: row.member, fields: { priority: 0 },
        targets: [{ id: 1, rev: 1 }, { id: second, rev: 1 }],
      }, 'sample'), /23514/)
      assert.equal(await store.eventTransport.version(), version)
      const all = await store.snapshot(null, 'sample')
      assert.deepEqual(all.issues[1], updated)
    } finally {
      await db.close()
    }
  } finally {
    await store.close()
  }
})
