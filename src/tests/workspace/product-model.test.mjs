import assert from 'node:assert/strict'
import test from 'node:test'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { productModelLimit } from '../../shared/product-model.mjs'
import { analyze } from '../../web/client/features/analytics/analytics.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

function fixture(t, models = [], other = []) {
  const store = fixtureStore()
  t.after(() => store.close())
  store.set('projects', store.getProjects().map((project, i) => ({
    ...project, productModels: i ? other : models,
  })))
  const sync = createWorkspaceSync(sqliteSyncSource(store))
  function write(input) {
    const result = store.mutate({ actor: 1, ...input })
    sync.record(committedChange(input, result))
    return result
  }
  return {
    ...store,
    sync,
    create: (fields = {}, project = 1) => write({ kind: 'create', project, fields: { title: '测试', ...fields } }),
    edit: (id, rev, fields) => write({ kind: 'edit', targets: [{ id, rev }], fields }),
  }
}

test('model uses extra, preserves other extensions and edits independently of version', (t) => {
  const { create, getIssue, edit, saveIssue, db } = fixture(t, ['X-01 Pro', 'X-01  Max'])
  const id = create({ productModel: '  X-01 Pro　', version: 2 })
  const extra = () => JSON.parse(db.prepare('SELECT extra FROM issues WHERE id=?').get(id).extra)
  assert.deepEqual(extra(), { productModel: 'X-01 Pro' })
  const initial = getIssue(id)
  assert.equal(initial.productModel, 'X-01 Pro')
  edit(id, 1, { productModel: ' X-01 Pro ' })
  assert.deepEqual(getIssue(id), initial)
  saveIssue({ ...initial, extension: { a: true } })
  edit(id, 1, { productModel: ' X-01  Max ' })
  const updated = getIssue(id)
  assert.equal(updated.version, 2)
  assert.equal(updated.rev, 2)
  assert.equal(updated.productModel, 'X-01  Max')
  assert.equal(updated.history.at(-1).action, '将产品型号修改为 X-01  Max')
  assert.throws(() => edit(id, 1, { productModel: '过期' }), { status: 409 })
  edit(id, 2, { version: 1 })
  assert.equal(getIssue(id).productModel, 'X-01  Max')
  edit(id, 3, { productModel: '　 ' })
  const cleared = getIssue(id)
  assert.deepEqual(extra(), { extension: { a: true } })
  assert.equal(Object.hasOwn(cleared, 'productModel'), false)
  assert.equal(cleared.history.at(-1).action, '清空了产品型号')
  edit(id, 4, { productModel: '' })
  assert.deepEqual(getIssue(id), cleared)
})

test('legacy blanks are no-ops; invalid create or edit cannot partially persist', (t) => {
  const limit = '甲'.repeat(productModelLimit)
  const { create, edit, snapshot, getIssue } = fixture(t, [limit])
  const id = create()
  const blank = create({ productModel: '  ' })
  assert.equal(Object.hasOwn(getIssue(blank), 'productModel'), false)
  const before = snapshot()
  edit(id, 1, { productModel: '' })
  for (const productModel of [null, 1, true, {}, ['Z'], limit + 'X', 'A\nB', 'A\0B', 'A\ud800', 'A\u2028B']) {
    const error = { status: 400, message: /产品型号/ }
    assert.throws(() => create({ productModel }), error)
    assert.throws(() => edit(id, 1, { version: 2, productModel }), error)
  }
  assert.deepEqual(snapshot(), before)
  edit(id, 1, { productModel: ' ' + limit + ' ' })
  assert.equal(getIssue(id).productModel, limit)
})

test('catalog model text cannot create a legacy state transition in reports', (t) => {
  const productModel = 'A，将状态修改为 已关闭，B'
  const { create, edit, getIssue } = fixture(t, [productModel])
  const id = create()
  edit(id, 1, { productModel })
  const issue = getIssue(id)
  assert.equal(issue.productModel, productModel)
  assert.equal(analyze([issue], 1, issue.updated).closed, 0)
})

test('project-scoped reset and deltas carry model replacement and removal', async (t) => {
  const { create, edit, sync, getMembers } = fixture(t, ['A', 'A2'], ['B', 'B2'])
  const actor = { ...getMembers()[1], projects: [1] }
  const id = create({ productModel: 'A' })
  const hidden = create({ productModel: 'B' }, 2)
  const reset = await sync.read(actor)
  assert.deepEqual(reset.issues.map((i) => i.productModel), ['A'])
  edit(hidden, 1, { productModel: 'B2' })
  edit(id, 1, { productModel: 'A2' })
  const delta = await sync.read(actor, { cursor: reset.cursor })
  assert.equal(delta.type, 'delta')
  assert.deepEqual(delta.issues.map((i) => i.productModel), ['A2'])
  edit(id, 2, { productModel: '' })
  const cleared = await sync.read(actor, { cursor: delta.cursor })
  assert.equal(cleared.type, 'delta')
  assert.equal(cleared.issues[0].rev, 3)
  assert.equal(Object.hasOwn(cleared.issues[0], 'productModel'), false)
})
