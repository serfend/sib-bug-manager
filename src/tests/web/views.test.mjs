import test from 'node:test'
import assert from 'node:assert/strict'
import { nameError, parseViews, sameView, viewKey } from '../../web/client/features/issues/views.mjs'

const pages = ['缺陷管理', '我关注的', '线上问题']
const view = {
  page: '线上问题',
  filters: { tag: 0, state: 0, owner: 0, priority: 0, module: 0, environment: 0, version: 0 },
  q: 'SIB-12',
  sort: 'priority',
  asc: true,
  mode: '看板',
  size: 20,
  hidden: ['module', 'owner'],
  compact: true,
}
const saved = { id: 'one', name: 'P0 线上', view }

test('storage keys preserve existing team views and separate projects and accounts', () => {
  const keys = [viewKey(1, 11), viewKey(11, 1), viewKey(1, 1)]
  assert.equal(viewKey(1, 1), 'sib.views.v1.team.1.1')
  assert.equal(new Set(keys).size, keys.length)
})

test('round trips the exact source, zero-valued filters and list preferences in board mode', () => {
  const records = [saved, { id: 'two', name: '跟进', view: { ...view, page: '我关注的', mode: '列表' } }]
  assert.deepEqual(parseViews(JSON.stringify(records), pages), records)
})

test('ignores corrupt storage and invalid snapshots without widening filters or hiding the title', () => {
  for (const raw of [null, '{}', '{', 'null', '[null,42]']) assert.deepEqual(parseViews(raw, pages), [])
  const invalid = [
    { page: '项目概览' },
    { filters: { tag: 1 } },
    { filters: { tag: 0, state: 4 } },
    { filters: { tag: 0, owner: -1 } },
    { filters: { tag: 0, constructor: 0 } },
    { hidden: ['title'] },
    { hidden: ['id', 'id'] },
    { sort: 'missing' },
    { mode: 'other' },
    { size: 0 },
    { asc: 'false' },
  ].map((changes) => ({ ...saved, view: { ...view, ...changes } }))
  const records = [...invalid, saved, { ...saved, name: '重复编号' }, { ...saved, id: 'two' }]
  assert.deepEqual(parseViews(JSON.stringify(records), pages), [saved])
})

test('validation trims names, prevents ambiguous duplicates and permits renaming the same view', () => {
  assert.ok(nameError('  ', [saved]))
  assert.ok(nameError('默认视图', [saved]))
  assert.ok(nameError(' p0 线上 ', [saved]))
  assert.ok(nameError('长'.repeat(33), []))
  assert.equal(nameError('p0 线上', [saved], saved.id), '')
})

test('dirty state ignores order but tracks source, filters, display and sorting independently', () => {
  const filters = Object.fromEntries(Object.entries(view.filters).reverse())
  assert.equal(sameView(view, { ...view, filters, hidden: [...view.hidden].reverse() }), true)
  for (const changes of [
    { page: '我关注的' },
    { filters: { ...filters, owner: 1 } },
    { filters: {} },
    { q: '' },
    { asc: false },
    { sort: 'updated' },
    { compact: false },
    { hidden: [] },
    { mode: '列表' },
    { size: 50 },
  ])
    assert.equal(sameView(view, { ...view, ...changes }), false)
})
