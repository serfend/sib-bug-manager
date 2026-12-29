import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dailyExecution, planBreakdown, planProgress } from '../../web/client/features/issues/plan-metrics.mjs'
import { parseQuery, matchesQuery } from '../../web/client/features/issues/query.mjs'
import { issueColumns } from '../../web/client/features/issues/columns.mjs'

test('multi-link filters compare exact linked values without splitting punctuation in names', () => {
  const columns = issueColumns([], [
    { id: 1, name: '登录、注销', cases: [{ id: 1, code: 'TC-1' }] },
    { id: 2, name: '补测', cases: [{ id: 1, code: 'TC-2' }] },
  ])
  const issue = { testLinks: [{ planId: 1, caseId: 1 }, { planId: 2, caseId: 1 }] }
  const matches = (source) => matchesQuery(parseQuery(source), (key) => columns.values(issue, key))
  assert.ok(matches('所属计划 = 补测 AND 用例编号 = TC-2'))
  assert.ok(matches('所属计划 = 登录、注销 AND 用例编号 !~ TC-3'))
  assert.ok(!matches('所属计划 = 注销'))
  assert.ok(!matches('所属计划 != 补测'))
  assert.ok(!matches('用例编号 !~ TC-1'))
  assert.ok(matchesQuery(parseQuery('所属计划 = ""'), () => []))
})

test('progress uses planned cases, including skipped cases but not attempts, as its denominator', () => {
  const cases = Array.from({ length: 121 }, (_, index) => ({
    id: index + 1, module: 'A', result: index < 39 ? 1 : index === 39 ? 2 : 0,
  }))
  assert.deepEqual(planProgress(cases), {
    total: 121, tested: 40, counts: [81, 39, 1, 0, 0], passRate: '32.23%',
  })
  const linked = Array.from({ length: 9 }, (_, i) => ({
    id: i + 1, testLink: { planId: 1, caseId: i + 1 }, state: i < 2 ? 0 : i < 4 ? 6 : 3, workflow: 'scrum',
  }))
  assert.deepEqual(planBreakdown(cases, linked, 1).modules.get('A'), { cases: 121, defects: 9 })
  assert.deepEqual(planProgress([]), { total: 0, tested: 0, counts: [0, 0, 0, 0, 0], passRate: '0%' })
  assert.equal(planProgress([{ result: 2 }, { result: 3 }, { result: 4 }]).tested, 3)
})

test('daily execution distinguishes cases, attempts and local date boundaries', () => {
  const today = new Date(2026, 0, 1).getTime()
  const now = today + 12000
  const result = dailyExecution([
    { id: 1, history: [
      { result: 1, executed: today - 1 }, { result: 0, executed: today },
      { result: 4, executed: today }, { result: 1, executed: now },
      { result: 2, executed: now + 1 }, { result: 3, executed: today, legacy: true },
    ] },
    { id: 2, history: [{ result: 3, executed: today }] },
    { id: 3, result: 1, executor: 1, executed: today },
  ], 3, now)
  assert.deepEqual(result.map(({ date, attempts, cases }) => [date.getDate(), attempts, cases]),
    [[30, 0, 0], [31, 1, 1], [1, 3, 2]])
})

test('retesting and resetting separate assigned, pending, latest, legacy and recorded attempts', () => {
  const cases = [
    { id: 1, assignee: 2, module: 'A', result: 0,
      history: [{ result: 4, executor: 3 }, { result: 1, executor: 3 }, { result: 0, executor: 2 }] },
    { id: 2, assignee: 2, module: 'A', result: 1, executor: 3,
      history: [{ result: 3, executor: 2, legacy: true }, { result: 1, executor: 3 }] },
    { id: 3, module: '', result: 2, executor: 2, executed: 100 },
  ]
  const report = planBreakdown(cases, [
    { testLink: { planId: 1, caseId: 1 } }, { testLink: { planId: 1 } },
    { testLink: { planId: 1, caseId: 3 } },
  ], 1)
  assert.equal(report.attempts, 3)
  assert.equal(report.summaries, 2)
  assert.deepEqual(report.members.get(2), { assigned: 2, pending: 1, latest: 1, attempts: 0 })
  assert.deepEqual(report.members.get(3), { assigned: 0, pending: 0, latest: 1, attempts: 3 })
  assert.deepEqual(report.members.get(0), { assigned: 1, pending: 0, latest: 0, attempts: 0 })
  assert.deepEqual(report.modules.get('A'), { cases: 2, defects: 1 })
  assert.deepEqual(report.modules.get(''), { cases: 1, defects: 2 })
})

test('a multi-linked issue contributes once per plan, independently of the primary link and run count', () => {
  const cases = [{ id: 1, module: 'A', result: 0 }, { id: 2, module: 'B', result: 0 }]
  const a = { planId: 1, caseId: 1 }
  const b = { planId: 1, caseId: 2 }
  const other = { planId: 2, caseId: 2 }
  const report = planBreakdown(cases, [
    { testLinks: [other, a, { ...a, run: 1 }, { ...a, run: 3 }] },
    { testLinks: [a, b] }, { testLink: other }, { testLinks: [{ planId: 1 }, b] },
  ], 1)
  assert.deepEqual(report.modules.get('A'), { cases: 1, defects: 1 })
  assert.deepEqual(report.modules.get('B'), { cases: 1, defects: 1 })
  assert.deepEqual(report.modules.get('跨模块'), { cases: 0, defects: 1 })
})
