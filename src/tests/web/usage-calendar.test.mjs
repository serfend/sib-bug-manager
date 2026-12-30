import test from 'node:test'
import assert from 'node:assert/strict'
import { heatLevel, personalUsage, usageCalendar } from '../../web/client/features/accounts/usage-calendar.mjs'

test('usage counts only attributable events in authorized projects and uses local midnight', () => {
  const time = new Date(2025, 0, 1).getTime()
  const history = [
    { user: 1, time: time - 1, action: '创建了缺陷' },
    { user: 1, time, text: '评论' },
    { user: 2, time },
    { user: 1, time, wake: { day: 1, recipients: [1] } },
    { user: 1, time: new Date(2025, 0, 2).getTime() },
  ]
  const rows = [1, 2].map((project) => ({ project, id: project, title: '缺陷', history }))
  const visible = new Map([[1, {
    id: 1, testPlans: [{ id: 3, cases: [
      { id: 5, executor: 1, executed: time, result: 1, history: [
        { executor: 1, executed: time, result: 1 },
        { executor: 2, executed: time, result: 2 },
        { executor: 1, executed: time, result: 3, imported: true },
      ] },
      { id: 6, executor: 1, executed: time, result: 2 },
    ] }],
    baselines: [{ id: 7, owner: 2, reviewer: 1, created: time, completed: time, decisions: [
      { user: 1, time, sourceId: 5, result: '通过' },
    ] }],
  }]])
  const { days, years } = personalUsage(1, visible, rows, '2025-01-01')
  assert.deepEqual(years, ['2025', '2024'])
  assert.deepEqual([...days.keys()], ['2024-12-31', '2025-01-01'])
  assert.equal(days.get('2024-12-31').length, 1)
  const entries = days.get('2025-01-01')
  assert.deepEqual(entries.map((item) => item.kind), ['issue', 'test', 'test', 'review', 'review'])
  assert.deepEqual(entries[1].target, { kind: 'plan', project: 1, plan: 3, caseId: 5 })
  assert.deepEqual(entries[3].target, { kind: 'baseline', project: 1, baseline: 7 })
})

test('rolling calendar and filters compute independent totals, peaks, streaks and heat levels', () => {
  const issue = { kind: 'issue' }, run = { kind: 'test' }
  const usage = new Map([
    ['2024-01-02', [issue]], ['2024-12-29', [issue]], ['2024-12-31', [run]],
    ['2025-01-01', [issue, run]], ['2025-01-02', [issue]],
  ])
  const all = usageCalendar(usage, '2025-01-02', '', 'all')
  assert.equal(all.days.length, 365)
  assert.equal(all.days[0].day, '2024-01-04')
  assert.equal(all.days.at(-1).day, '2025-01-02')
  assert.deepEqual([all.active, all.longest, all.peak, all.total], [4, 3, 2, 5])
  const tests = usageCalendar(usage, '2025-01-02', '', 'test')
  assert.deepEqual([tests.active, tests.longest, tests.peak, tests.total], [2, 2, 1, 2])
  assert.deepEqual([0, 1, 2, 3, 4, 7, 8, 500].map(heatLevel), [0, 1, 2, 2, 3, 3, 4, 4])
})

test('Monday-first calendar aligns leap dates and covers a 54-week leap year', () => {
  const calendar = usageCalendar(new Map(), '2026-05-11', '2012', 'all')
  assert.equal(calendar.days.length, 366)
  assert.equal(calendar.weeks, 54)
  assert.equal(calendar.days[0].weekday, 6)
  assert.equal(calendar.days[59].day, '2012-02-29')
  assert.equal(calendar.days.at(-1).week, 53)
  assert.equal(calendar.days.at(-1).weekday, 0)
  assert.equal(calendar.months.length, 12)
  assert.equal(calendar.total, 0)
})
