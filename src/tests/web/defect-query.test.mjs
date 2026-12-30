import test from 'node:test'
import assert from 'node:assert/strict'
import { formatQuery, matchesQuery, parseQuery } from '../../web/client/features/issues/query.mjs'
import { issueColumns, sortKeys } from '../../web/client/features/issues/columns.mjs'
import { parseViews, sameView } from '../../web/client/features/issues/views.mjs'

test('structured conditions round-trip quoted values, dates, exact membership, AND and OR', () => {
  const issue = { id: 42, priority: 1, title: '提示 "AND" 结果', tags: [1, 2], dueDate: '2026-01-21' }
  const columns = issueColumns([], [])
  const matches = (source) => {
    const query = parseQuery(source)
    assert.deepEqual(parseQuery(formatQuery(query)), query)
    return matchesQuery(query, (field) => columns.text(issue, field))
  }
  assert.ok(matches('编号 = #42 AND 优先级 = P1 AND 标签 = 后端'))
  assert.ok(matches('编号 = SIB-1 OR 标题 ~ ' + JSON.stringify('"AND" 结果')))
  assert.ok(matches('截止时间 >= 2026-01-21 AND 开始时间 = ""'))
  assert.equal(matches('开始时间 <= 2026-01-21'), false)
  assert.equal(matches('标签 != 前端 OR 标题 !~ 提示'), false)
  for (const input of ['标题 ~ ""', '开始时间 = 2026-02-30', '编号 = 42 AND', '失效 = a',
    'a', '标题 = x AND 标签 = y OR 状态 = z', '标题 > 1', '状态 = "半截']) {
    assert.throws(() => parseQuery(input), input)
  }
})

test('owner filters match each full name while exports retain the entire assignment', () => {
  const issue = { owner: 1, owners: [1, 2] }
  const columns = issueColumns([{ id: 1, name: '甲' }, { id: 2, name: '乙方' }], [])
  const matches = (q) => matchesQuery(parseQuery(q), (field) => columns.values(issue, field))
  assert.equal(columns.text(issue, 'owner'), '甲、乙方')
  assert.ok(matches('负责人 = 乙方'))
  assert.ok(matches('负责人 != 乙'))
  assert.equal(matches('负责人 != 甲'), false)
})

test('stored plan views fail closed for invalid queries, scopes, column layouts and plan ids', () => {
  const view = { page: '测试计划', filters: {}, planId: 1, sort: 'created', asc: true, q: '42',
    scope: '编号', mode: '列表', compact: false, size: 100, order: sortKeys, hidden: ['module'],
    pinned: ['title', 'id'], query: 'severity = 严重' }
  const saved = { id: 'ok', name: '回归', view }
  for (const invalid of [{ query: 'bad' }, { planId: 0 }, { scope: '无效' }, { order: ['id'] },
    { pinned: ['module'] }, { pinned: ['id', 'title', 'created', 'owner'] }]) {
    const bad = { id: 'bad', name: '失效', view: { ...view, ...invalid } }
    assert.deepEqual(parseViews(JSON.stringify([bad, saved]), ['测试计划']), [saved])
    assert.equal(sameView(view, bad.view), false)
  }
})
