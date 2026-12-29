import test from 'node:test'
import assert from 'node:assert/strict'
import { dateError } from '../../shared/defect-fields.mjs'
import { gsxDraftError } from '../../web/client/features/issues/gsx-draft.mjs'
import {
  columnsFor, gsxSuggestions, issueColumns, sortKeys,
} from '../../web/client/features/issues/columns.mjs'
import { formatQuery, matchesQuery, parseQuery } from '../../web/client/features/issues/query.mjs'
import { parseViews } from '../../web/client/features/issues/views.mjs'

const members = [
  { id: 1, name: '测试甲', role: '测试工程师' },
  { id: 2, name: '开发乙', role: '开发工程师' },
  { id: 3, name: '观察员丙', role: '观察员' },
]
const issue = {
  defectProfile: 'gsx', workflow: 'kanban', title: '不能提交', description: '未产生请求',
  owner: 2, tester: 1, department: '客户端', affiliation: '试点 A',
  severity: '建议', frequency: '仅出现一次', category: '蓝牙问题', foundVersion: '1.0',
  priority: 4, environment: 3, state: 3,
}

test('GSX checks trimmed required fields, enum membership and title boundary without treating P0 as empty', () => {
  assert.equal(gsxDraftError({ ...issue, title: '字'.repeat(255), priority: 0 }, members), '')
  assert.match(gsxDraftError({ ...issue, title: '字'.repeat(256) }, members), /255/)
  for (const key of ['title', 'description', 'severity', 'frequency', 'category', 'foundVersion']) {
    assert.ok(gsxDraftError({ ...issue, [key]: '  ' }, members), key)
  }
  for (const change of [{ tester: 0 }, { owner: undefined }, { priority: -1 }, { priority: 5 },
    { severity: '轻微' }, { frequency: '偶现' }, { category: '功能' }]) {
    assert.ok(gsxDraftError({ ...issue, ...change }, members))
  }
})

test('new GSX assignees must be collaborators; unchanged historical assignments survive', () => {
  for (const key of ['tester', 'owner']) {
    for (const id of [3, 99]) {
      const former = { ...issue, [key]: id }
      assert.match(gsxDraftError(former, members, issue), /协作权限/)
      assert.equal(gsxDraftError({ ...former, title: '补充说明' }, members, former), '')
    }
  }
})

test('GSX text suggestions use distinct values; multiline, overlong and invalid dates fail', () => {
  const rows = [issue, { department: ' 客户端 ' }, {}, { department: '后端' }]
  assert.deepEqual(gsxSuggestions(rows, 'department'), ['客户端', '后端'])
  assert.deepEqual(gsxSuggestions(rows, 'affiliation'), ['试点 A'])
  for (const key of ['department', 'affiliation']) {
    assert.equal(gsxDraftError({ ...issue, [key]: '字'.repeat(64) }, members), '')
    for (const value of ['字'.repeat(65), '一\n二', '一\u2028二']) {
      assert.match(gsxDraftError({ ...issue, [key]: value }, members), /单行文本/)
    }
  }
  assert.match(gsxDraftError({ ...issue, startDate: '2026-02-30' }, members), /无效/)
  assert.ok(dateError({ startDate: '2026-04-05', dueDate: '2026-04-04' }))
})

test('columns, export and query resolve GSX dictionaries independently of workflow', () => {
  const data = issueColumns(members, [])
  const legacy = { ...issue, defectProfile: undefined, priority: 0 }
  assert.equal(data.text(legacy, 'priority'), 'P0 紧急')
  assert.equal(data.text(legacy, 'environment'), '开发环境')
  assert.equal(data.text({ ...issue, priority: 0 }, 'priority'), 'P0 最高')
  assert.equal(data.text({ ...issue, environment: 2 }, 'environment'), '预生产环境')
  for (const key of ['tester', 'department', 'affiliation']) assert.equal(data.text(legacy, key), '')
  const source = '测试人员 = 测试甲 AND 处理部门 = 客户端 AND 归属项目 = "试点 A" AND 优先级 = P4 AND 环境 = 注册环境'
  const parsed = parseQuery(source, 'gsx')
  assert.deepEqual(parseQuery(formatQuery(parsed), 'gsx'), parsed)
  assert.ok(matchesQuery(parsed, (key) => data.text(issue, key)))
  assert.throws(() => parseQuery(source), /未知字段/)
  assert.throws(() => parseQuery('tester = 1'), /未知字段/)
  assert.ok(data.compare('frequency', true)({ ...issue, frequency: '大概率复现' }, issue) < 0)
})

test('GSX fields and P4 persist only in GSX project views, including plan lists', () => {
  const pages = ['测试计划']
  const view = { page: '测试计划', planId: 2, q: '', filters: { priority: 4, state: 6 }, mode: '列表',
    sort: 'tester', asc: true, order: columnsFor('gsx').sortKeys, hidden: ['affiliation'],
    pinned: ['department'], size: 20, compact: false, query: '测试人员 = 测试甲' }
  const record = { id: 'gsx', name: '补测', view }
  const raw = JSON.stringify([record])
  assert.deepEqual(parseViews(raw, pages, 'kanban', 'gsx'), [record])
  assert.deepEqual(parseViews(raw, pages, 'kanban'), [])
  assert.deepEqual(parseViews(raw, pages, 'legacy', 'gsx'), [])
  assert.equal(sortKeys.includes('tester'), false)
  const plain = { ...view, filters: {}, query: '', sort: 'state', order: sortKeys, hidden: [], pinned: [] }
  for (const change of [{ filters: { priority: 4 } }, { query: view.query }, { sort: 'tester' },
    { hidden: ['affiliation'] }, { pinned: ['department'] }]) {
    assert.deepEqual(parseViews(JSON.stringify([{ ...record, view: { ...plain, ...change } }]), pages), [])
  }
})
