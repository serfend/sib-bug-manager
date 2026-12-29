import assert from 'node:assert/strict'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteAttachments } from '../../api/sqlite/sqlite-attachments.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function exercise(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const attachments = store.attachments ?? sqliteAttachments(store)
  const expires = Date.now() + 120000
  const register = (login, options) => accounts.register({
    login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
  }, { digest: login, previous: '', expires })
  const actor = await register('admin', { first: true, project: '旧项目' })
  await accounts.createInvite('admin', { code: 'join', role: '测试工程师', project: 1, expires })
  const tester = await register('tester', { code: 'join' })
  const admin = await accounts.current('admin')
  const read = async (id) => (await store.snapshot(admin, 'admin')).issues.find((row) => row.id === id)
  const write = async (input) => store.mutate({ actor, project: 1, ...input }, 'admin')
  const scoped = async (input) => store.mutate({ actor: tester, project: 1, ...input }, 'tester')
  const create = (project, fields = {}) => write({ project, kind: 'create', fields: { title: '登录失败', ...fields } })
  const other = await write({ kind: 'project', name: '看板', workflow: 'kanban' })
  const planId = await write({ kind: 'testPlan', action: 'create', name: '登录验证' })
  const source = await create(1, { testLink: { planId }, tags: [1, 2] })
  const primary = await create(1)
  const hidden = await create(other)
  const pair = (id, rev, main, version, action = 'merge') => ({
    kind: 'duplicate', action, targets: [{ id, rev }, { id: main, rev: version }],
  })
  await assert.rejects(scoped(pair(source, 1, hidden, 1)), { status: 404 })
  await assert.rejects(write(pair(source, 1, hidden, 1)), { status: 404 })
  const merge = pair(source, 1, primary, 1)
  const targets = [{ id: source }]
  await scoped({ kind: 'watch', targets, watch: true })
  await scoped({ kind: 'comment', targets, text: '保留在原单' })
  const ctx = { session: 'admin', issue: source, recheck: () => admin }
  const data = Buffer.from('synthetic evidence')
  const file = await attachments.upload(ctx, {
    name: 'test.txt', type: 'text/plain', kind: 'general', data, width: null, height: null,
  }, () => {})
  const before = await read(source)
  const sync = createWorkspaceSync(null)
  const cursor = store.sync && (await store.sync(sync, {}, 'tester')).cursor
  await scoped(merge)
  const from = await read(source), to = await read(primary)
  assert.equal(from.duplicateOf, primary)
  assert.deepEqual(to.duplicateSources, [source])
  assert.deepEqual(from.history.slice(0, -1), before.history)
  assert.deepEqual(from.followers, [actor, tester])
  assert.deepEqual(to.followers, [actor])
  assert.deepEqual(from.testLink, { planId })
  assert.deepEqual(from.tags, [1, 2])
  assert.deepEqual([from.rev, to.rev, from.state, to.state], [2, 2, 0, 0])
  for (const [i, peer] of [[from, primary], [to, source]]) {
    const event = i.history.at(-1)
    assert.equal(event.user, tester)
    assert.equal(event.time, from.updated)
    assert.match(event.action, new RegExp('SIB-' + peer))
    assert.equal(event.toState, undefined)
  }
  if (cursor) {
    const delta = await store.sync(sync, { cursor }, 'tester')
    assert.equal(delta.type, 'delta')
    assert.deepEqual(delta.issues, [to, from])
  }
  await assert.rejects(scoped(merge), { status: 409 })
  const edit = (id, fields) => write({ kind: 'edit', targets: [{ id, rev: 2 }], fields })
  await edit(source, { description: '后补证据', state: 1 })
  await assert.rejects(write(pair(source, 2, primary, 2, 'undo')), { status: 409 })
  await edit(primary, { title: '更新主项' })
  await assert.rejects(write(pair(source, 3, primary, 2, 'undo')), { status: 409 })
  await write({ kind: 'comment', targets, text: '归并后补充' })
  await write(pair(source, 3, primary, 3, 'undo'))
  const restored = await read(source)
  assert.equal(restored.rev, 4)
  assert.equal(restored.duplicateOf, undefined)
  assert.equal(restored.description, '后补证据')
  assert.equal(restored.state, 1)
  assert.deepEqual(restored.testLink, { planId })
  assert.deepEqual(restored.followers, before.followers)
  assert.equal(restored.history.at(-2).text, '归并后补充')
  assert.match(restored.history.at(-1).action, /撤销归并/)
  assert.equal((await read(primary)).title, '更新主项')
  assert.equal((await read(primary)).duplicateSources, undefined)
  assert.deepEqual(Buffer.from((await attachments.download({ ...ctx, id: file.id })).data), data)
  assert.equal((await attachments.list({ ...ctx, issue: primary })).files.length, 0)

  const choices = [await create(other), await create(other)]
  const race = await Promise.allSettled(choices.map((id) => write({ ...pair(hidden, 1, id, 1), project: other })))
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(race.find((r) => r.status === 'rejected').reason.status, 409)
  const winner = (await read(hidden)).duplicateOf
  assert.deepEqual((await read(winner)).duplicateSources, [hidden])
  assert.equal((await read(choices.find((id) => id !== winner))).rev, 1)
  assert.equal((await read(hidden)).workflow, 'kanban')
}

test('SQLite: duplicate and undo preserve provenance, later edits and a single primary', async (t) => {
  const store = openStore(':memory:')
  t.after(store.close)
  await exercise(store)
})

test('PostgreSQL: same duplicate contract, both ids sync and competing writes serialize', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    await exercise(store)
  } finally {
    await store.close()
  }
})
