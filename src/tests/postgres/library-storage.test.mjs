import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteAttachments } from '../../api/sqlite/sqlite-attachments.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { directorySources } from '../../api/postgres/transfer.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const query = { project: 1, q: '', module: '', children: false, page: 1, size: 20 }

async function initialize(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const expires = Date.now() + 120000
  async function register(login, options) {
    await accounts.register({ login, name: login, salt: 'test', hash: Buffer.from('test'), ...options },
      { digest: login, previous: '', expires })
    return accounts.current(login)
  }
  const admin = await register('admin', { first: true, project: 'A' })
  await store.mutate({ actor: admin.id, kind: 'project', name: 'B' }, 'admin')
  await accounts.createInvite('admin', { code: 'join', role: '测试工程师', project: 1, expires })
  const member = await register('member', { code: 'join' })
  const fields = {
    code: 'Ä-001', title: 'Old name', module: '旧模块', precondition: '预置', notes: '说明',
    steps: [{ description: '打开', expected: '成功' }], caseType: '功能测试',
    importance: 0, automated: false, maintainer: member.id,
  }
  const save = { kind: 'testLibrary', actor: admin.id, project: 1, action: 'save', fields }
  const write = async (change) => store.mutate({ ...save, ...change }, 'admin')
  const read = async (options) => store.libraryPage(member, { ...query, ...options }, 'member')
  return { accounts, admin, member, fields, read, write }
}

async function exercise(store) {
  const { accounts, admin, member, fields, read, write } = await initialize(store)
  assert.deepEqual(await read(), { items: [], modules: [], total: 0, page: 1 })
  const id = await write({})
  const initial = (await read()).items[0]
  assert.equal(initial.maintainer, member.id)
  assert.equal(initial.author, admin.id)
  assert.equal(await write({ project: 2, fields: { ...fields, maintainer: admin.id } }), id)
  await assert.rejects(read({ project: 2, id }), { status: 403 })
  await assert.rejects(read({ project: 2 }), { status: 403 })
  await assert.rejects(async () => store.libraryPage(member, query), { status: 401 })
  await assert.rejects(async () => store.libraryPage(member, query, 'admin'), { status: 401 })
  await assert.rejects(write({ fields: { ...fields, code: ' ä-001 ' } }), { status: 400 })
  const planId = await write({ kind: 'testPlan', action: 'create', name: '计划' })
  const plan = { action: 'plan', planId, rev: 1, items: [{ id, version: 1 }] }
  await write(plan)
  for (let version = 1; version <= 21; version++) {
    assert.equal(await write({ id, version, fields: { ...fields, title: '更新 %_ ' + version, module: 'A/B' } }), id)
  }
  await assert.rejects(write({ id, version: 1 }), { status: 409 })
  const history = await read({ id })
  assert.equal(history.total, 22)
  assert.deepEqual(history.items.map((v) => v.version), Array.from({ length: 20 }, (_, i) => 22 - i))
  const older = await read({ id, page: 2 })
  assert.equal(older.items.length, 2)
  assert.deepEqual(older.items[1], initial)
  assert.equal((await read({ q: 'old' })).total, 0)
  for (let i = 1; i <= 24; i++) {
    const module = i === 1 ? 'A/B/C' : i === 2 ? 'A/BB' : ''
    await write({ fields: { ...fields, code: 'T-' + i, title: 'Title ' + i, module } })
  }
  const first = await read()
  const second = await read({ page: 2 })
  assert.equal(first.total, 25)
  assert.equal(first.items.length, 20)
  assert.equal(second.page, 2)
  assert.equal(second.items.length, 5)
  assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 25)
  assert.deepEqual(second.modules, ['A/B', 'A/B/C', 'A/BB'])
  assert.equal((await read({ size: 50 })).items.length, 25)
  assert.equal((await read({ module: 'A/B' })).total, 1)
  assert.equal((await read({ module: 'A/B', children: true })).total, 2)
  assert.equal((await read({ module: 'A/B', children: true, q: 'TITLE' })).total, 1)
  assert.equal((await read({ q: '%_' })).total, 1)
  assert.deepEqual((await read({ q: 'ä-00' })).items, [history.items[0]])
  const snapshot = async () => (await store.snapshot(member, 'member')).projects[0]
  const before = await snapshot()
  assert.deepEqual(Object.keys(before).sort(), ['id', 'libraryRev', 'name', 'testPlans'])
  assert.equal(before.libraryRev, 46)
  assert.deepEqual(before.testPlans[0].cases[0].source, initial)
  const refs = [{ id, version: 22 }, { id: 23, version: 1 }]
  await assert.rejects(write({ ...plan, rev: 2, items: [...refs, { id: 24, version: 99 }] }), { status: 409 })
  assert.deepEqual(await snapshot(), before)
  await write({ ...plan, rev: 2, items: refs })
  const after = await snapshot()
  assert.equal(after.libraryRev, 46)
  assert.deepEqual(after.testPlans[0].cases.map((c) => c.source.version), [22, 1])
  await accounts.changeMember('admin', () => ({ id: member.id, role: member.role, projects: [2] }))
  await assert.rejects(read({ id }), { status: 403 })
  await accounts.logout('member')
  await assert.rejects(read({ project: 2 }), { status: 401 })
}

test('SQLite library: project scope, immutable versions, paging, module boundaries and plans', async (t) => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  await exercise(store)
})

test('SQLite pages 4204 cases after reopening; a failed revision write rolls back the head and version', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-library-'))
  const filename = join(dir, 'cases.sqlite')
  const source = openStore(':memory:')
  let reopened
  t.after(() => {
    source.close()
    reopened?.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { fields, member, write, read } = await initialize(source)
  for (let id = 1; id <= 4204; id++) {
    await write({ fields: { ...fields, code: 'T-' + id, module: '产品/' + (id % 8) } })
  }
  assert.deepEqual(source.snapshot(member).projects, [{ id: 1, name: 'A', libraryRev: 4204 }])
  source.db.exec(`CREATE TEMP TRIGGER reject_revision BEFORE INSERT ON workspace WHEN NEW.key='projects'
    BEGIN SELECT RAISE(ABORT, 'revision blocked'); END`)
  await assert.rejects(write({ id: 1, version: 1, fields: { ...fields, code: 'T-1', title: '不应保存' } }),
    /revision blocked/)
  assert.equal((await read({ id: 1 })).total, 1)
  source.db.prepare('VACUUM INTO ?').run(filename)
  reopened = openStore(filename)
  const last = reopened.libraryPage(member, { ...query, size: 100, page: 43 }, 'member')
  assert.equal(last.total, 4204)
  assert.equal(last.modules.length, 8)
  assert.deepEqual(last.items.map((item) => item.id), [4, 3, 2, 1])
  assert.equal(last.items.at(-1).title, fields.title)
  assert.equal(reopened.libraryPage(member, { ...query, module: '产品/1' }, 'member').total, 526)
  assert.equal(reopened.libraryPage(member, { ...query, q: '不应保存' }, 'member').total, 0)
})

test('PostgreSQL library: project scope, immutable versions, paging, module boundaries and plans', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    await exercise(store)
  } finally {
    await store.close()
  }
})

test('SQLite import sources preserve both tables, reject missing versions, and accept pre-library workspaces', async (t) => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  const { write, read, fields } = await initialize(store)
  const id = await write({})
  await write({ id, version: 1, fields: { ...fields, title: '最新' } })
  const sources = () => directorySources(store.db)
  const records = (name) => [...sources().find((source) => source.name === name).rows(true)]
  assert.equal(records('projects')[0].libraryRev, 2)
  assert.deepEqual(records('library_versions').map((row) => JSON.parse(row.data)).reverse(), (await read({ id })).items)
  assert.deepEqual(records('library_cases').map((row) => [row.code, row.version]), [['ä-001', 2]])
  store.db.exec("UPDATE library_cases SET title='stale'")
  assert.throws(() => records('library_versions'), /内容与索引/)
  store.db.exec('DELETE FROM library_versions WHERE version=1')
  assert.throws(sources, /版本链/)
  store.db.exec('DROP TABLE library_cases')
  assert.throws(sources, /表不完整/)
  store.db.exec('DROP TABLE library_versions')
  assert.throws(sources, /修订号/)
  store.set('projects', [{ id: 1, name: 'A' }, { id: 2, name: 'B' }])
  assert.deepEqual(records('library_versions'), [])
  assert.deepEqual(records('library_cases'), [])
})

test('SQLite to PostgreSQL verifies all library versions, heads and project revisions', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'library.sqlite')
  const source = openStore(filename)
  let expected
  try {
    sqliteAttachments(source)
    const { write, read, fields } = await initialize(source)
    const id = await write({})
    await write({ id, version: 1, fields: { ...fields, title: '新版本', module: '新/模块' } })
    expected = await read({ id })
  } finally {
    source.close()
  }
  const counts = await migrateTeam({ filename, url, importing: true })
  assert.equal(counts.library_versions, 2)
  assert.equal(counts.library_cases, 1)
  assert.deepEqual(await migrateTeam({ filename, url }), counts)
  const target = await openTeamPostgres(url)
  try {
    const login = await target.accounts.byLogin('member')
    await target.accounts.login(login, { previous: '', digest: 'new', expires: Date.now() + 60000 })
    const actor = await target.accounts.current('new')
    assert.deepEqual(await target.libraryPage(actor, { ...query, id: 1 }, 'new'), expected)
    assert.equal((await target.snapshot(actor, 'new')).projects[0].libraryRev, 2)
    await target.mutate({ kind: 'testLibrary', action: 'save', project: 1, actor: actor.id, id: 1, version: 2,
      fields: { ...expected.items[0], title: '导入后改版' } }, 'new')
    await assert.rejects(migrateTeam({ filename, url }), /核对失败/)
  } finally {
    await target.close()
  }
})
