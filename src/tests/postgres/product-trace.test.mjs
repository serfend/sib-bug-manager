import assert from 'node:assert/strict'
import test from 'node:test'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { traceValues } from '../../shared/product-trace.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('PostgreSQL persists trace fields, rolls back invalid combinations and syncs removals', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    const actor = await store.accounts.register({
      login: 'admin', name: 'admin', salt: 'test', hash: Buffer.from('test'), first: true, project: 'A',
    }, { digest: 'admin', previous: '', expires: Date.now() + 120000 })
    const write = (input) => store.mutate({ actor, project: 1, ...input }, 'admin')
    const id = await write({ kind: 'create', fields: {
      title: '样品追溯', batchNumber: ' 00007 ', bluetoothNumber: 'Ble.00a', serialNumber: '0018293028490079',
      production: { type: 'NPI制样', parts: ['点胶', '电极'] },
    } })
    const edit = (rev, fields) => write({ kind: 'edit', targets: [{ id, rev }], fields })
    const sync = createWorkspaceSync(null)
    const start = await store.sync(sync, {}, 'admin')
    assert.deepEqual(traceValues(start.issues[0]), ['00007', 'Ble.00a', '0018293028490079', 'NPI制样', '电极、点胶'])
    await assert.rejects(edit(1, {
      batchNumber: '00009', production: { type: '研发制样', parts: ['全流程', '电极'] },
    }), { status: 400 })
    assert.deepEqual((await store.snapshot(null, 'admin')).issues, start.issues)
    await edit(1, { bluetoothNumber: '00123', production: { type: '生产量产' } })
    const updated = (await store.snapshot(null, 'admin')).issues[0]
    assert.deepEqual(traceValues(updated), ['00007', '00123', '0018293028490079', '生产量产', ''])
    await edit(2, { batchNumber: '', serialNumber: '', production: {} })
    const delta = await store.sync(sync, { cursor: start.cursor }, 'admin')
    assert.equal(delta.type, 'delta')
    assert.deepEqual(traceValues(delta.issues[0]), ['', '00123', '', '', ''])
    assert.equal(Object.hasOwn(delta.issues[0], 'production'), false)
    assert.equal(Object.hasOwn(delta.issues[0], 'serialNumber'), false)
  } finally {
    await store.close()
  }
})
