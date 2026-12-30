import test from 'node:test'
import assert from 'node:assert/strict'
import { issueColumns } from '../../web/client/features/issues/columns.mjs'
import { matchesQuery, parseQuery } from '../../web/client/features/issues/query.mjs'
import { parseViews } from '../../web/client/features/issues/views.mjs'

const legacy = ['待处理', '处理中', '待验证', '已关闭', '挂起']
const kanban = ['新提交', '处理中', '已修复', '已发布', '重新打开', '已拒绝', '挂起']
const eight = ['新提交', '处理中', '已修复', '关闭', '重新打开', '已发布', '已拒绝', '挂起']
const workflows = { legacy, kanban, scrum: eight, waterfall: eight, hybrid: eight }

test('list and export state cells resolve per issue, including old rows without a workflow', () => {
  const data = issueColumns([], [])
  for (const [workflow, labels] of Object.entries(workflows)) {
    const issues = labels.map((_, state) => ({ state, workflow }))
    assert.deepEqual(issues.map((i) => data.text(i, 'state')), labels)
    assert.deepEqual(issues.slice().reverse().sort(data.compare('state', true)), issues)
    assert.equal(data.text({ state: labels.length, workflow }, 'state'), '')
  }
  assert.deepEqual(legacy.map((_, state) => data.text({ state }, 'state')), legacy)
})

test('state queries resolve different meanings of the same stored index', () => {
  const data = issueColumns([], [])
  const matches = (issue, source) => matchesQuery(parseQuery(source), (key) => data.text(issue, key))
  assert.ok(matches({ state: 3 }, '状态 = 已关闭'))
  assert.ok(matches({ workflow: 'scrum', state: 3 }, '状态 = 关闭 AND 状态 != 已关闭'))
  assert.ok(matches({ workflow: 'kanban', state: 3 }, '状态 = 已发布'))
  assert.ok(matches({ workflow: 'waterfall', state: 5 }, '状态 ~ 发布'))
  assert.ok(matches({ workflow: 'kanban', state: 5 }, '状态 = 已拒绝 AND 状态 !~ 发布'))
  assert.ok(matches({ workflow: 'hybrid', state: 7 }, '状态 = 挂起'))
})

test('saved filters validate against the current workflow and reject invalid views as a whole', () => {
  const record = (state) => ({
    id: String(state), name: '状态 ' + state,
    view: { page: '缺陷管理', filters: { state, priority: 0 }, q: '', sort: 'state', asc: true,
      mode: '看板', size: 20, hidden: [], compact: false },
  })
  const rows = Array.from({ length: 9 }, (_, i) => record(i))
  const raw = JSON.stringify([...rows, record(-1), record(1.1), record('07')])
  assert.deepEqual(parseViews(raw, ['缺陷管理']), rows.slice(0, 5))
  for (const [workflow, labels] of Object.entries(workflows)) {
    assert.deepEqual(parseViews(raw, ['缺陷管理'], workflow), rows.slice(0, labels.length))
  }
})
