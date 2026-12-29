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

test('model filters distinguish literal strings, missing models and unrestricted legacy views', () => {
  const record = (productModel) => ({
    id: 'model', name: '型号分诊', view: { ...view, filters: { ...view.filters, productModel } },
  })
  for (const value of ['', '0', 'MX  Pro', '未填写']) {
    const scoped = record(value)
    assert.deepEqual(parseViews(JSON.stringify([scoped, saved]), pages), [scoped, saved])
    assert.equal(sameView(scoped.view, view), false)
    assert.equal(sameView(scoped.view, record('mx  pro').view), false)
  }
  for (const value of [null, 0, true, ['MX'], {}, ' MX ', 'A\nB', 'M'.repeat(65)]) {
    assert.deepEqual(parseViews(JSON.stringify([record(value), saved]), pages), [saved])
  }
})

test('reporter filters coexist with legacy views and changing or clearing them marks a view dirty', () => {
  const filters = { ...view.filters, reporter: 42 }
  const scoped = { ...view, filters }
  const records = [saved, { id: 'two', name: '历史创建人', view: scoped }]
  const parsed = parseViews(JSON.stringify(records), pages)
  assert.deepEqual(parsed, records)
  assert.equal(sameView(scoped, parsed[1].view), true)
  assert.equal(sameView(scoped, { ...view, filters: { ...filters, reporter: 43 } }), false)
  assert.equal(sameView(scoped, view), false)
})

test('an invalid reporter rejects the whole snapshot without affecting neighboring views', () => {
  for (const reporter of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '42', null, false, [42], {}]) {
    const invalid = {
      id: 'invalid',
      name: '损坏的视图',
      view: { ...view, filters: { ...view.filters, reporter } },
    }
    assert.deepEqual(parseViews(JSON.stringify([invalid, saved]), pages), [saved])
  }
})

test('sample filters round trip independently and distinguish unspecified choices from no filter', () => {
  const scoped = (filters) => ({ ...view, filters: { ...view.filters, ...filters } })
  for (const sampleChanged of [0, 1, 2]) {
    for (const sampleVerification of [0, 1, 2, 3]) {
      const both = scoped({ sampleChanged, sampleVerification })
      const records = [
        saved,
        { id: 'change', name: '样品变更', view: scoped({ sampleChanged }) },
        { id: 'verification', name: '验证类型', view: scoped({ sampleVerification }) },
        { id: 'sample', name: '样品复核', view: both },
      ]
      assert.deepEqual(parseViews(JSON.stringify(records), pages), records)
      assert.equal(sameView(both, records[1].view), false)
      assert.equal(sameView(both, records[2].view), false)
    }
  }
  const unspecified = scoped({ sampleChanged: 2, sampleVerification: 3 })
  assert.equal(sameView(unspecified, scoped({ sampleChanged: 1, sampleVerification: 3 })), false)
  assert.equal(sameView(unspecified, scoped({ sampleChanged: 2, sampleVerification: 2 })), false)
})

test('invalid sample criteria reject the entire view, preserving other saved scopes', () => {
  for (const [field, limit] of Object.entries({ sampleChanged: 3, sampleVerification: 4 })) {
    for (const value of [-1, limit, 1.5, '0', '未注明', null, false, [0], {}]) {
      const filters = { ...view.filters, sampleChanged: 0, sampleVerification: 0, [field]: value }
      const invalid = { id: 'bad', name: '无效样品筛选', view: { ...view, filters } }
      assert.deepEqual(parseViews(JSON.stringify([invalid, saved]), pages), [saved])
    }
  }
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
