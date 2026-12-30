import assert from 'node:assert/strict'
import test from 'node:test'
import { traceKeys, traceLabels, traceLimit } from '../../shared/product-trace.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

function fixture(t) {
  const store = fixtureStore()
  t.after(() => store.close())
  return {
    ...store,
    create: (fields = {}) => store.mutate({ actor: 1, project: 1, kind: 'create', fields: { title: '追溯', ...fields } }),
    edit: (id, rev, fields) => store.mutate({ actor: 1, kind: 'edit', targets: [{ id, rev }], fields }),
  }
}

test('SQLite preserves independent identifiers, ordered production parts and unrelated extras', (t) => {
  const { create, edit, getIssue, db } = fixture(t)
  const id = create({
    batchNumber: '  000035  ', bluetoothNumber: 'bLe-00  A', serialNumber: '0000000001234567890',
    production: { type: '研发制样', parts: ['包装', '电极'] }, sampleChange: { changed: false },
  })
  const extra = () => JSON.parse(db.prepare('SELECT extra FROM issues WHERE id=?').get(id).extra)
  assert.deepEqual(extra(), {
    batchNumber: '000035', bluetoothNumber: 'bLe-00  A', serialNumber: '0000000001234567890',
    production: { type: '研发制样', parts: ['电极', '包装'] }, sampleChange: { changed: false },
  })
  edit(id, 1, { batchNumber: ' 000035', production: { type: '研发制样', parts: ['包装', '电极'] } })
  assert.equal(getIssue(id).rev, 1)
  edit(id, 1, { bluetoothNumber: '00:01:02:00:0A:bf', production: { type: '生产样机' } })
  const latest = getIssue(id)
  assert.deepEqual(latest.production, { type: '生产样机' })
  assert.equal(latest.bluetoothNumber, '00:01:02:00:0A:bf')
  assert.equal(latest.serialNumber, '0000000001234567890')
  assert.match(latest.history.at(-1).action, /蓝牙号.*生产样机/)
  assert.ok(!latest.history.at(-1).action.includes(latest.bluetoothNumber))
  assert.throws(() => edit(id, 1, { batchNumber: '过期值' }), { status: 409 })
  const clear = { batchNumber: ' ', bluetoothNumber: '', serialNumber: '　', production: {} }
  edit(id, 2, clear)
  edit(id, 3, clear)
  assert.equal(getIssue(id).rev, 3)
  assert.deepEqual(extra(), { sampleChange: { changed: false } })
})

test('identifiers reject non-text, invalid characters and overflow without partial changes', (t) => {
  const { create, edit, snapshot, getIssue } = fixture(t)
  const id = create()
  const before = snapshot()
  for (const key of traceKeys) {
    const error = { status: 400, message: new RegExp(traceLabels[key]) }
    for (const value of [null, 123, false, {}, [], 'A\nB', 'a\0', '\ud800', 'a\u2028b', 'a'.repeat(traceLimit + 1)]) {
      assert.throws(() => create({ [key]: value }), error)
      assert.throws(() => edit(id, 1, { title: '不应提交', [key]: value }), error)
    }
    edit(id, 1, { [key]: '  ' })
  }
  assert.deepEqual(snapshot(), before)
  const serialNumber = '0'.repeat(traceLimit)
  edit(id, 1, { serialNumber: ' ' + serialNumber + ' ' })
  assert.equal(getIssue(id).serialNumber, serialNumber)
})

test('production selection is optional, closed and mutually exclusive in both create and edit', (t) => {
  const { create, edit, getIssue, snapshot } = fixture(t)
  const id = create({ production: {} })
  assert.equal(Object.hasOwn(getIssue(id), 'production'), false)
  const before = snapshot()
  for (const production of [
    null, 0, '生产样机', [], { type: '未知' }, { type: ['生产量产'] }, { other: '' }, { parts: ['电极'] },
    { type: '生产量产', parts: ['全流程'] }, { type: '生产样机', parts: ['点胶'] },
    { type: '研发制样', parts: '电极' }, { type: '研发制样', parts: ['电极', '电极'] },
    { type: 'NPI制样', parts: ['未知'] }, { type: 'NPI制样', parts: ['包装', '全流程'] },
  ]) {
    assert.throws(() => create({ production }), { status: 400 })
    assert.throws(() => edit(id, 1, { serialNumber: '001', production }), { status: 400 })
  }
  assert.deepEqual(snapshot(), before)
  edit(id, 1, { production: { type: 'NPI制样', parts: ['全流程'] } })
  edit(id, 2, { production: { type: '生产量产' } })
  assert.deepEqual(getIssue(id).production, { type: '生产量产' })
})
