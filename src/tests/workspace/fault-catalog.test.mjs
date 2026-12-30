import assert from 'node:assert/strict'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { directorySources } from '../../api/postgres/transfer.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { createWorkspaceSync, committedChange } from '../../api/sync/workspace-sync.mjs'
import { faultGroups, projectPreset } from '../../shared/fault-catalog.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function contract(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const sync = createWorkspaceSync(store.sync ? null : sqliteSyncSource(store))
  const expires = Date.now() + 60000
  async function register(login, details) {
    return accounts.register({ ...details, name: login, login, salt: 'test', hash: Buffer.from('test') },
      { digest: login, previous: '', expires })
  }
  const owner = await register('owner', { first: true, project: 'A' })
  const second = await store.mutate({ actor: owner, kind: 'project', name: 'B' }, 'owner')
  await accounts.createInvite('owner', { code: 'invite', project: 1, role: '开发工程师', expires })
  const member = await register('member', { code: 'invite' })
  const read = async (cursor) => store.sync ? store.sync(sync, { cursor }, 'member')
    : sync.read(await accounts.current('member'), { cursor })
  const initial = await read()
  let rev = 0
  async function write(data) {
    const input = { actor: owner, kind: 'fault', project: 1, rev, ...data }
    const result = await store.mutate(input, 'owner')
    if (!store.sync) sync.record(committedChange(input, result))
    rev++
    return result
  }
  await assert.rejects(async () => store.mutate({ actor: member, kind: 'fault', rev, action: 'preset', name: '越权' }, 'member'),
    { status: 403 })
  const root = await write({ action: 'preset', name: '电路板' })
  const groupId = await write({ action: 'save', presetId: root, name: '电源' })
  const child = await write({ action: 'preset', name: '样机', parentId: root })
  const leaf = await write({ action: 'preset', name: '量产', parentId: child })
  await write({ action: 'apply', presetId: leaf, projectIds: [1] })
  await write({ action: 'apply', presetId: root, projectIds: [second] })
  const detail = await write({ action: 'save', presetId: root, groupId, name: '欠压' })
  await write({ action: 'save', presetId: child, groupId, name: '漏电' })
  await write({ action: 'save', presetId: root, id: groupId, name: '供电' })
  await write({ action: 'save', presetId: leaf, id: detail, name: '电压过低' })
  const delta = await read(initial.cursor)
  assert.equal(delta.type, 'delta')
  assert.deepEqual(delta.faultCatalog.assignments, { 1: leaf })
  assert.deepEqual(delta.faultCatalog.presets.map((p) => p.name), ['量产'])
  const groups = (c, id = 1) => faultGroups(c, projectPreset(c, id))
  assert.equal(groups(delta.faultCatalog)[0].name, '供电')
  const details = (c, id) => groups(c, id)[0].details.map((d) => d.name)
  assert.deepEqual(details(delta.faultCatalog), ['电压过低', '漏电'])
  const snapshot = async () => (await store.snapshot(undefined, 'owner')).faultCatalog
  assert.deepEqual(details(await snapshot(), second), ['欠压'])
  await assert.rejects(write({ action: 'save', presetId: root, name: '漏电', groupId }), /同名/)
  await assert.rejects(write({ action: 'remove', presetId: root, id: groupId }), /依赖/)
  await assert.rejects(write({ action: 'preset', presetId: child, name: '样机', parentId: 1 }), /依赖/)
  await assert.rejects(write({ action: 'preset', presetId: root, parentId: leaf, name: '电路板' }), /循环/)
  await assert.rejects(write({ action: 'removePreset', presetId: child }), /子预设/)
  await assert.rejects(write({ action: 'removePreset', presetId: leaf }), /关联项目/)
  await assert.rejects(write({ action: 'apply', presetId: child, projectIds: [1, 999] }), /有效项目/)
  await assert.rejects(write({ action: 'preset', name: '并发', rev: 0 }), { status: 409 })
  await write({ action: 'remove', presetId: leaf, id: detail })
  assert.deepEqual(details(await snapshot()), ['漏电'])
  await write({ action: 'restore', presetId: leaf, id: detail })
  assert.deepEqual(details(await snapshot()), ['欠压', '漏电'])
  await write({ action: 'remove', presetId: child, id: groupId })
  assert.deepEqual(groups(await snapshot()), [])
  assert.deepEqual(details(await snapshot(), second), ['欠压'])
  await write({ action: 'restore', presetId: child, id: groupId })
  assert.deepEqual(details(await snapshot()), ['欠压', '漏电'])
  if (store.db) {
    const source = directorySources(store.db).find((s) => s.name === 'fault_catalog')
    assert.deepEqual(JSON.parse(source.rows()[0].data), await snapshot())
  }
  await write({ action: 'apply', presetId: 1, projectIds: [1, second] })
  await write({ action: 'removePreset', presetId: leaf })
  assert.deepEqual((await snapshot()).assignments, {})
}

test('SQLite: fault inheritance, project assignment, visibility, conflicts and transfer', async (t) => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  await contract(store)
})

test('PostgreSQL: fault inheritance, project assignment, visibility and conflicts', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try { await contract(store) } finally { await store.close() }
})
