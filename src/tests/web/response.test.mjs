import test from 'node:test'
import assert from 'node:assert/strict'
import { byDepartment, hour, responseRows, summarize } from '../../web/client/features/analytics/response.mjs'

const now = hour * 100
const event = (h, fromState, toState) => ({ time: h * hour, fromState, toState })
const issue = (state, history = [], fields = {}) => ({ state, created: 0, updated: now, history, ...fields })
const report = (issues) => responseRows(issues, { 1: '质量' }, now)

test('first intake exit survives a reopen, but only the latest current completion counts', () => {
  const events = [event(1, 0, 1), event(2, 1, 2), event(3, 2, 3), event(4, 3, 0)]
  const reopened = issue(0, events)
  const closed = issue(3, [...events, event(6, 0, 1), event(8, 1, 2), event(10, 2, 3)].reverse())
  const rows = report([reopened, closed, issue(3, [{ time: 0, action: '开始处理' },
    { time: hour, action: '提交验证' }, { time: 2 * hour, action: '验证通过' }])])
  assert.deepEqual(rows.map((r) => r.response), [hour, hour, 0])
  assert.deepEqual(rows.map((r) => r.completion), [null, 10 * hour, 2 * hour])
  assert.equal(summarize(rows, hour).meanClose, 6 * hour)
  assert.equal(summarize(rows, hour).pending, 0)
})

test('only valid workflow transitions count, including direct triage and kanban release', () => {
  const rows = report([
    issue(3, [event(1, 0, 3), event(2, 0, 2), event(3, 2, 3)], { workflow: 'kanban' }),
    issue(6, [event(2, 0, 6)], { workflow: 'scrum' }),
    issue(7, [event(4, 0, 7)], { workflow: 'waterfall' }),
    issue(1, [{ action: '开始处理', time: hour }], { workflow: 'hybrid' }),
    issue(2, [event(-1, 0, 1), event(5, 1, 2), event(101, 0, 1)]),
    issue(3, [{ time: hour, text: '开始处理' }]),
    issue(0, [], { created: now + 1 }), issue(1, [], { duplicateOf: 1 }),
  ])
  assert.deepEqual(rows.map((r) => r.response), [2 * hour, 2 * hour, 4 * hour, null, null, null])
  assert.equal(rows[0].completion, 3 * hour)
  const s = summarize(rows, 4 * hour)
  assert.equal(s.unknown, 3)
  assert.equal(s.assessed, 3)
  assert.equal(s.rate, 1)
})

test('SLA includes late pending, excludes pending at the threshold and counts response at the threshold', () => {
  const rows = report([
    ...[1, 4, 12, 24, 25].map((n) => issue(1, [event(n, 0, 1)])),
    issue(0, [{ time: hour, assignedTo: 1 }]), issue(0, [], { created: now - 4 * hour }),
  ])
  const s = summarize(rows, 4 * hour)
  assert.equal(s.rate, 2 / 6)
  assert.equal(s.pending, 2)
  assert.equal(s.overdue, 1)
  assert.equal(s.longest, now)
  assert.equal(s.median, 12 * hour)
  assert.equal(s.p90, 25 * hour)
  assert.deepEqual(s.counts, [1, 1, 1, 1, 1])
  assert.equal(summarize(rows.slice(0, 2), hour).median, 2.5 * hour)
  assert.equal(summarize(rows.slice(-1), 4 * hour).rate, null)
  for (const key of ['average', 'median', 'p90', 'meanClose', 'longest', 'rate'])
    assert.equal(summarize([], hour)[key], null)
})

test('group by trimmed explicit department first, then local owner mapping, retaining unassigned issues', () => {
  const rows = report([
    issue(1, [event(3, 0, 1)], { department: ' 电子研发 ', owner: 1 }),
    issue(0, [], { owner: 1, department: ' ' }), issue(0, [], { owner: 2 }), issue(0, [], { owner: 0 }),
  ])
  assert.deepEqual(byDepartment(rows, hour).map((d) => [d.department, d.total, d.average]),
    [['电子研发', 1, 3 * hour], ['质量', 1, null], ['', 2, null]])
})
