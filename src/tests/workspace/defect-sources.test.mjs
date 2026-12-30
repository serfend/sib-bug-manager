import assert from 'node:assert/strict'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { directorySources } from '../../api/postgres/transfer.mjs'
import { committedChange } from '../../api/sync/workspace-sync.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function contract(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const expires = Date.now() + 60000
  const register = (login, options) => accounts.register({
    login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
  }, { digest: login, previous: '', expires })
  const actor = await register('admin', { first: true, project: '设备' })
  await accounts.createInvite('admin', { code: 'invite', project: 1, role: '观察员', expires })
  const viewer = await register('reader', { code: 'invite' })
  const read = async (login = 'admin') => store.snapshot(await accounts.current(login), login)
  const write = async input => store.mutate({ actor, project: 1, ...input }, 'admin')
  const fields = { title: ' 接口变更 ', reference: 'CR-01', subject: '外壳', detail: '', owner: actor,
    date: '2026-12-15', status: '待处理' }
  const create = { kind: 'defectSource', type: 'design', action: 'create', fields }
  assert.deepEqual(committedChange(create), { directory: true })
  await assert.rejects(async () => store.mutate({ ...create, actor: viewer, project: 1 }, 'reader'), { status: 403 })
  for (const patch of [{ title: ' ' }, { date: '2026-02-29' }, { status: 'invalid' }, { owner: viewer }]) {
    await assert.rejects(write({ ...create, fields: { ...fields, ...patch } }), { status: 400 })
  }
  const design = await write(create)
  assert.equal((await read('reader')).projects[0].defectSources[0].title, '接口变更')
  await assert.rejects(write({ ...create, fields: { ...fields, reference: 'cr-01' } }), { status: 409 })
  const complaint = await write({ ...create, type: 'complaint' })
  const edit = { kind: 'defectSource', action: 'edit', id: design, rev: 1, fields: { ...fields, status: '跟进中' } }
  await write(edit)
  await assert.rejects(write(edit), { status: 409 })
  const other = await write({ kind: 'project', name: '独立项目' })
  await write({ ...create, project: other })
  assert.equal((await read('reader')).projects.length, 1)
  const sourceLink = { project: 1, action: 'link', id: design }
  const issue = { kind: 'create', fields: { title: '端子松动', sourceLink } }
  await assert.rejects(write({ ...issue, project: other }), { status: 400 })
  await assert.rejects(write({ ...issue, fields: { title: '无来源', sourceLink: { ...sourceLink, id: 88 } } }), { status: 404 })
  assert.equal((await read()).issues.length, 0)
  const one = await write(issue)
  const two = await write({ kind: 'create', fields: { title: '线束过短' } })
  const link = { kind: 'edit', targets: [{ id: one, rev: 1 }, { id: two, rev: 1 }],
    fields: { sourceLink: { ...sourceLink, id: complaint } } }
  await assert.rejects(write({ ...link, targets: [link.targets[0], { id: two, rev: 0 }] }), { status: 409 })
  await assert.rejects(write({ ...link, fields: { sourceLink } }), { status: 409 })
  await assert.rejects(async () => store.mutate({ ...link, project: 1, actor: viewer }, 'reader'), { status: 403 })
  await write(link)
  const first = async () => (await read()).issues.find(i => i.id === one)
  assert.deepEqual((await first()).sourceIds, [design, complaint])
  assert.match((await first()).history[0].action, /关联设计变更 DC-001/)
  await write({ ...link, targets: [{ id: one, rev: 2 }], fields: { sourceLink: { ...sourceLink, action: 'unlink' } } })
  assert.deepEqual((await first()).sourceIds, [complaint])
  assert.equal((await first()).rev, 3)
  assert.match((await first()).history.at(-1).action, /解除关联设计变更/)
  const project = (await read()).projects[0]
  assert.equal(project.defectSources[0].status, '跟进中')
  if (store.db) {
    const table = directorySources(store.db).find(row => row.name === 'projects')
    assert.deepEqual(JSON.parse(table.rows()[0].defectSources), project.defectSources)
  }
}

test('SQLite: track sources, multiple links, permissions, transfer and atomic conflicts', async t => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  await contract(store)
})

test('PostgreSQL: track sources, multiple links, permissions and atomic conflicts', isolated, async t => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try { await contract(store) } finally { await store.close() }
})
