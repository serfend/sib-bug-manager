import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteAttachments } from '../../api/sqlite/sqlite-attachments.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { directorySources } from '../../api/postgres/transfer.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const common = { page: 1, size: 20, module: '', q: '', children: false }
const fields = {
  code: 'TC-SAME', title: '公开标题', module: '模块/目录', precondition: '', notes: '内部备注',
  automated: false, importance: 0, caseType: '功能测试', steps: [{ description: '步骤', expected: '结果' }],
}

async function setup(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const expires = Date.now() + 180000
  async function register(login, options) {
    await accounts.register({ login, name: login, hash: Buffer.from('test'), salt: 'test', ...options },
      { previous: '', digest: login, expires })
    return accounts.current(login)
  }
  const admin = await register('admin', { first: true, project: '日常' })
  const write = async (project, data, user = admin, session = user.name) =>
    store.mutate({ actor: user.id, project, kind: 'testLibrary', ...data }, session)
  await write(1, { kind: 'project', name: '外部项目' })
  await write(1, { kind: 'project', name: '未授权项目' })
  await accounts.createInvite('admin', { code: 'join', project: 1, role: '测试工程师', expires })
  const user = await register('member', { code: 'join' })
  const grant = (project, access, rev) => write(project, { action: 'access', member: user.id, access, rev })
  const save = { action: 'save', fields: { ...fields, maintainer: admin.id } }
  for (const project of [1, 2, 3]) {
    await write(project, { ...save, fields: { ...save.fields, title: '库用例' + project } })
    await write(project, { kind: 'testPlan', action: 'create', name: '项目业务' + project })
  }
  return { admin, user, write, grant, save, accounts }
}

async function exercise(store) {
  const { admin, user, write, grant, save, accounts } = await setup(store)
  const page = async (project, id) => store.libraryPage(user, { ...common, project, id }, 'member')
  const search = async (q = 'tc-same', page = 1) => store.librarySearch(user, { q, current: 1, page }, 'member')
  const snapshot = () => store.snapshot(user, 'member')
  const plan = { action: 'plan', planId: 1, rev: 1, items: [{ id: 1, version: 1 }] }
  assert.equal((await page(1)).total, 1)
  await assert.rejects(page(2), { status: 403 })
  await assert.rejects(page(3, 1), { status: 403 })
  await assert.rejects(write(1, { action: 'access', member: user.id, access: 'read', rev: 0 }, user), { status: 403 })
  await assert.rejects(write(1, { action: 'access', member: admin.id, access: 'none', rev: 0 }), { status: 400 })
  await assert.rejects(grant(2, 'admin', 0), { status: 400 })
  assert.equal(await grant(2, 'read', 0), 1)
  await assert.rejects(grant(2, 'maintain', 0), { status: 409 })
  const shared = await snapshot()
  assert.deepEqual(shared.projects.map((p) => p.id), [1])
  assert.deepEqual(shared.members.find((m) => m.id === user.id).libraryShares, [{ id: 2, access: 'read', libraryRev: 1 }])
  assert.doesNotMatch(JSON.stringify(shared), /外部项目|未授权项目|项目业务[23]|库用例|libraryPolicy|模块/)
  assert.equal((await page(2, 1)).items[0].title, '库用例2')
  await assert.rejects(write(2, save, user), { status: 403 })
  await assert.rejects(write(2, plan, user), { status: 403 })
  await assert.rejects(write(2, { kind: 'testPlan', action: 'create', name: '越权' }, user), { status: 403 })
  const hits = await search()
  assert.deepEqual(hits.items.map((i) => [i.project, i.id]), [[1, 1], [2, 1]])
  assert.deepEqual(Object.keys(hits.items[0]).sort(), ['code', 'id', 'project', 'title', 'updated', 'version'])
  assert.deepEqual(await search('用例3'), { items: [], more: false })
  assert.equal((await search('tc- 用例2')).items.length, 1)
  for (const q of [' ', 'x'.repeat(161), 'ab\0', null]) await assert.rejects(search(q), { status: 400 })
  await assert.rejects(search('x', 0), { status: 400 })
  await grant(2, 'maintain', 1)
  await write(2, { ...save, fields: { ...fields, code: '维护', maintainer: user.id } }, user)
  await assert.rejects(write(2, plan, user), { status: 403 })
  await grant(2, 'inherit', 2)
  assert.equal((await search()).items.length, 1)
  await assert.rejects(page(2, 1), { status: 403 })
  await assert.rejects(write(2, save, user), { status: 403 })
  await write(1, plan, user)
  await grant(1, 'read', 0)
  await assert.rejects(write(1, save, user), { status: 403 })
  await assert.rejects(write(1, plan, user), { status: 403 })
  await grant(1, 'none', 1)
  await write(1, { ...save, id: 1, version: 1, fields: { ...save.fields, title: '不可见新版本' } })
  await assert.rejects(page(1), { status: 403 })
  await assert.rejects(page(1, 1), { status: 403 })
  await assert.rejects(write(1, { ...plan, rev: 2, items: [{ id: 1, version: 2 }] }, user), { status: 403 })
  assert.deepEqual(await search(), { items: [], more: false })
  await write(1, { kind: 'testPlan', action: 'execute', planId: 1, caseId: 1, rev: 2, result: 1 }, user)
  const projectOnly = await snapshot()
  assert.doesNotMatch(JSON.stringify(projectOnly), /libraryPolicy|libraryRev|libraryShares|不可见新版本/)
  assert.equal(projectOnly.projects[0].libraryAccess, 'none')
  const item = projectOnly.projects[0].testPlans[0].cases[0]
  assert.equal(item.source.title, '库用例1')
  assert.equal(item.result, 1)
  await grant(1, 'inherit', 2)
  for (let i = 0; i < 33; i++) {
    await write(1, { ...save, fields: { ...save.fields, code: fields.code + '-' + i } })
  }
  const first = await search()
  const next = await search('tc-same', 2)
  assert.equal(first.items.length, 30)
  assert.equal(first.items[0].code, fields.code)
  assert.ok(first.more && !next.more)
  assert.equal(new Set([...first.items, ...next.items].map((i) => i.id)).size, 34)
  await grant(2, 'maintain', 3)
  await accounts.changeMember('admin', () => ({ id: user.id, projects: [1], role: '观察员' }))
  await assert.rejects(write(2, save, user), { status: 403 })
  await assert.rejects(grant(1, 'maintain', 3), { status: 400 })
  await accounts.logout('member')
  await assert.rejects(search(), { status: 401 })
  await assert.rejects(page(2), { status: 401 })
  await assert.rejects(write(2, save, user), { status: 401 })
}

test('SQLite: library grants, scoped search, revocation, frozen execution and sessions', async (t) => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  await exercise(store)
  const projects = store.getProjects()
  projects[0].libraryPolicy.grants[999] = 'read'
  store.set('projects', projects)
  assert.throws(() => directorySources(store.db), /用例库授权无效/)
})

test('PostgreSQL: same grants, scoped search, revocation, frozen execution and sessions', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try { await exercise(store) } finally { await store.close() }
})

test('migration preserves explicit denial and external read grant without importing sessions', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'access.sqlite')
  const source = openStore(filename)
  try {
    sqliteAttachments(source)
    const { grant } = await setup(source)
    await grant(1, 'none', 0)
    await grant(2, 'read', 0)
  } finally { source.close() }
  const counts = await migrateTeam({ filename, url, importing: true })
  assert.deepEqual(await migrateTeam({ filename, url }), counts)
  const target = await openTeamPostgres(url)
  try {
    const login = await target.accounts.byLogin('member')
    await target.accounts.login(login, { previous: '', digest: 'new', expires: Date.now() + 60000 })
    const user = await target.accounts.current('new')
    await assert.rejects(target.libraryPage(user, { ...common, project: 1 }, 'new'), { status: 403 })
    assert.equal((await target.libraryPage(user, { ...common, project: 2 }, 'new')).total, 1)
    assert.deepEqual((await target.librarySearch(user, { q: 'TC-', page: 1 }, 'new')).items.map((i) => i.project), [2])
  } finally { await target.close() }
})
