import assert from 'node:assert/strict'
import test from 'node:test'
import {
  executionColumns, executionData, executionKeys, executionModules, initialLayout, matchesModule, pinLimit,
} from '../../web/client/features/issues/execution-columns.mjs'

const rows = [
  { id: 1, code: 'C-10', title: '流程 2', module: '订单/退货/原路返回', assignee: 1, priority: 0,
    result: 4, executor: 1, executed: 220 },
  { id: 2, code: 'C-2', title: '流程 10', module: '订单/退货单', assignee: 2, priority: 2,
    result: 1, executor: 2, executed: 90 },
  { id: 3, code: 'C-3', title: '流程 2', module: '订单/退货', result: 0 },
  { id: 4, code: 'C-4', title: '流程 3', module: '', result: 0 },
]
const data = executionData([{ id: 1, name: '张三' }, { id: 2, name: '李四' }], new Map([[2, 2]]))

test('module filter includes implicit ancestors but respects segment boundaries and exact mode', () => {
  assert.deepEqual(new Set(executionModules(rows)), new Set(['订单', '订单/退货', '订单/退货单', '订单/退货/原路返回']))
  const ids = (path, children) => rows.filter((r) => matchesModule(r.module, path, children)).map((r) => r.id)
  assert.deepEqual(ids('', true), [1, 2, 3, 4])
  assert.deepEqual(ids('订单', false), [])
  assert.deepEqual(ids('订单', true), [1, 2, 3])
  assert.deepEqual(ids('订单/退货', false), [3])
  assert.deepEqual(ids('订单/退货', true), [1, 3])
})

test('natural, numeric and member sorts keep ties stable, blanks last and source order intact', () => {
  const ids = (key, asc = true) => data.sort(rows, key, asc).map((r) => r.id)
  assert.deepEqual(ids('code'), [2, 3, 4, 1])
  assert.deepEqual(ids('title'), [1, 3, 4, 2])
  assert.deepEqual(ids('priority'), [1, 2, 3, 4])
  assert.deepEqual(ids('priority', false), [2, 1, 3, 4])
  assert.deepEqual(ids('assignee'), [2, 1, 3, 4])
  assert.deepEqual(ids('executor', false), [1, 2, 3, 4])
  assert.deepEqual(ids('result'), [3, 4, 2, 1])
  assert.deepEqual(ids('executed'), [2, 1, 3, 4])
  assert.deepEqual(ids('executed', false), [1, 2, 3, 4])
  assert.deepEqual(ids('defects', false), [2, 1, 3, 4])
  assert.deepEqual(ids(''), [1, 2, 3, 4])
  assert.equal(data.value(rows[0], 'history'), 1)
  assert.equal(data.value(rows[2], 'history'), 0)
  assert.equal(data.value(rows[0], 'version'), undefined)
  assert.equal(data.value(rows[0], 'actual'), undefined)
})

test('snapshot columns and step evidence use the selected version and only the latest current execution', () => {
  const source = {
    ...rows[0], version: 7, author: 1, maintainer: 2, importance: 0, updated: 110,
    caseType: '功能测试', automated: false, notes: '备注', precondition: '已付款',
    steps: [{ description: '打开订单', expected: '显示订单' }, { description: '退款', expected: '' }],
  }
  const run = { result: 4, executor: 1, executed: 220, version: 7, note: '复测',
    stepResults: [{ result: 1, actual: '正常' }, { result: 4, actual: '超时' }] }
  const item = { ...rows[0], source, history: [{ ...run, executed: 190, note: '初测' }, run] }
  for (const key of executionKeys) assert.notEqual(data.value(item, key), undefined, key)
  assert.equal(data.value(item, 'version'), 7)
  assert.equal(data.value(item, 'importance'), 0)
  assert.equal(data.value(item, 'automated'), '手动')
  assert.equal(data.value(item, 'maintainer'), '李四')
  assert.equal(data.value(item, 'steps'), '1. 打开订单\n2. 退款')
  assert.equal(data.value(item, 'expected'), '1. 显示订单\n2. 未填写')
  assert.equal(data.value(item, 'actual'), '1. 正常\n2. 超时')
  assert.equal(data.value(item, 'conclusions'), '1. 通过\n2. 失败')
  assert.equal(data.value(item, 'note'), '复测')
  const reset = { ...item, result: 0, executor: undefined, executed: undefined,
    history: [...item.history, { result: 0, executor: 1, executed: 240, note: '重置' }] }
  for (const key of ['actual', 'conclusions', 'note', 'executed', 'executor']) {
    assert.equal(data.value(reset, key), undefined, key)
  }
  assert.equal(data.value(reset, 'history'), 3)
  assert.equal(data.value(reset, 'version'), 7)
})

test('frozen prefix respects configured order, hidden columns, selection width and five-column cap', () => {
  const layout = { ...initialLayout, pinned: ['notes', 'title', 'code', 'version', 'result', 'assignee', 'module'] }
  const cols = executionColumns(layout, 1600, 42)
  assert.equal(pinLimit, 5)
  assert.deepEqual(cols.filter((c) => c.left != null).map((c) => c.key), ['title', 'code', 'version', 'result', 'assignee'])
  assert.equal(cols[0].left, 42)
  assert.equal(cols[1].left, 42 + cols[0].size)
  assert.equal(cols.length, initialLayout.order.length)
  assert.deepEqual(cols.slice(5).map((c) => c.key), ['module', 'priority', 'executor', 'executed', 'defects'])
  assert.equal(executionColumns(layout, 1600, 0)[0].left, 0)
})

test('mobile layouts reserve horizontal scrolling space without altering column preferences', () => {
  const layout = { ...initialLayout, pinned: ['code', 'title', 'assignee'] }
  const sticky = (width) => executionColumns(layout, width, 42).filter((c) => c.left != null).map((c) => c.key)
  assert.deepEqual(sticky(270), [])
  assert.deepEqual(sticky(340), ['code'])
  assert.deepEqual(sticky(1200), ['code', 'title', 'assignee'])
})
