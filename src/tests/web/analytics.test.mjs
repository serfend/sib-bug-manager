import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, dayStart, releaseRisk } from '../../web/client/features/analytics/analytics.mjs'

const hour = 3600000
const at = (day, h = 0) => new Date(2026, 0, day, h).getTime()
const legacy = (day, action) => ({ time: at(day), action })
const change = (day, fromState, toState, h = 0) => ({ time: at(day, h), fromState, toState })

test('empty ranges and large constant balances contain no synthetic activity', () => {
  const empty = analyze([])
  assert.equal(empty.days.length, 14)
  assert.equal(empty.meanClose, null)
  assert.equal(empty.passRate, null)
  for (const day of empty.days) {
    assert.equal(day.total, 0)
    assert.deepEqual(day.counts, [0, 0, 0, 0, 0])
  }
  const issues = Array(12000).fill({ state: 3, created: at(-30), updated: at(4), history: [] })
  const range = analyze(issues, 7, at(7))
  assert.equal(range.closed, 0)
  assert.equal(range.created, 0)
  assert.equal(range.meanClose, null)
  for (const day of range.days) assert.deepEqual(day.counts, [0, 0, 0, 12000, 0])
})

test('structured histories give the correct end-of-day balances for an arbitrary scope', () => {
  const issues = Array.from({ length: 32 }, (_, i) => {
    const first = i % 10 + 1
    const state = i % 4
    return {
      state, owner: i % 3, module: i % 5, created: at(first), updated: at(first + state),
      history: Array.from({ length: state }, (_, step) => change(first + step + 1, step, step + 1)),
    }
  })
  const scope = issues.filter((issue) => issue.owner === 1 || issue.module === 4)
  const { days } = analyze(scope, 14, at(14))
  for (const [index, day] of days.entries()) {
    const end = days[index + 1]?.time ?? Infinity
    const existing = scope.filter((issue) => issue.created < end)
    const counts = [0, 0, 0, 0, 0]
    for (const issue of existing) {
      const steps = issue.history.filter((event) => event.time < end).length
      counts[steps]++
    }
    assert.deepEqual(day.counts, counts)
    assert.equal(day.total, existing.length)
  }
})

test('legacy compound actions distinguish backtracking, verification failure and reopening', () => {
  const issue = {
    state: 0,
    created: at(1),
    history: [
      legacy(1, '创建了缺陷'),
      legacy(2, '将优先级修改为 P0，将状态修改为 处理中，领取了缺陷'),
      legacy(3, '将状态修改为 待处理'),
      legacy(4, '开始处理'),
      legacy(4, '提交验证'),
      legacy(5, '将状态修改为 处理中（验证未通过），将模块修改为 系统设置'),
      { time: at(5, 1), text: '将状态修改为 已关闭' },
      legacy(5, '将负责人修改为 验证通过'),
      legacy(6, '将状态修改为 待验证'),
      legacy(6, '将状态修改为 已关闭'),
      legacy(7, '将状态修改为 待处理（重新打开）'),
    ],
  }
  const stats = analyze([issue], 7, at(7))
  assert.deepEqual(
    stats.days.map((d) => d.counts.indexOf(1)),
    [0, 1, 0, 2, 1, 3, 0],
  )
  assert.equal(stats.created, 1)
  assert.equal(stats.closed, 1)
  assert.equal(stats.rejected, 1)
  assert.equal(stats.passRate, 0.5)
  assert.equal(stats.reopened, 1)
  assert.equal(stats.meanClose, at(6) - at(1))
})

test('structured changes win; count each cycle even with tied times and out-of-order history', () => {
  const history = Object.freeze([
    change(4, 2, 3, 5),
    change(1, 0, 1),
    change(1, 1, 2),
    { ...change(2, 2, 3), action: '开始处理' },
    change(2, 3, 0, 8),
    change(2, 0, 1, 8),
    change(2, 1, 2, 8),
    change(3, 2, 3, 8),
    change(3, 3, 0, 8),
    change(3, 0, 1, 8),
    change(3, 1, 2, 8),
    change(3, 2, 3, 8),
    change(4, 3, 0, 2),
    change(4, 0, 1, 2),
    change(4, 1, 2, 2),
  ])
  const issue = { created: at(1), state: 3, history }
  const stats = analyze([issue], 2, at(4, 5))
  assert.equal(stats.created, 0)
  assert.equal(stats.closed, 3)
  assert.equal(stats.reopened, 2)
  assert.equal(stats.meanClose, ((24 + 0 + 3) * hour) / 3)
  assert.equal(stats.passRate, 1)
  assert.deepEqual(
    stats.days.map((d) => d.closed),
    [2, 1],
  )
  assert.deepEqual(
    stats.days.map((d) => d.counts),
    [
      [0, 0, 0, 1, 0],
      [0, 0, 0, 1, 0],
    ],
  )
  assert.deepEqual(analyze([issue], 1, at(4, 3)).days[0].counts, [0, 0, 1, 0, 0])
})

test('respect creation, prior state, today cutoff and incomplete legacy data without guessing events', () => {
  const { days, closed, meanClose } = analyze(
    [
      { created: at(2), state: 1, history: [change(3, 2, 1)] },
      { created: at(3), state: 3, history: [legacy(3, '开始处理')], updated: at(4) },
      { created: at(4, 1), state: 2, history: [] },
    ],
    4,
    at(4),
  )
  assert.deepEqual(
    days.map((d) => d.total),
    [0, 1, 2, 2],
  )
  assert.deepEqual(
    days.map((d) => d.counts),
    [
      [0, 0, 0, 0, 0],
      [0, 0, 1, 0, 0],
      [0, 2, 0, 0, 0],
      [0, 1, 0, 1, 0],
    ],
  )
  assert.equal(closed, 0)
  assert.equal(meanClose, null)
})

test('local midnights include the next day exactly, even across 23/25-hour days', (t) => {
  const previous = process.env.TZ
  t.after(() => {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })
  process.env.TZ = 'America/New_York'
  for (const [month, date, hours] of [
    [2, 9, 23],
    [10, 2, 25],
  ]) {
    const midnight = new Date(2025, month, date).getTime()
    const next = dayStart(midnight, 1)
    assert.equal(next - midnight, hours * hour)
    const result = analyze(
      [
        { created: midnight - 1, state: 1, history: [{ time: next, fromState: 0, toState: 1 }] },
        { created: next - 1, state: 0, history: [] },
        { created: next, state: 0, history: [] },
      ],
      2,
      next,
    )
    assert.deepEqual(
      result.days.map((d) => d.time),
      [midnight, next],
    )
    assert.deepEqual(
      result.days.map((d) => d.created),
      [1, 1],
    )
    assert.deepEqual(
      result.days.map((d) => d.counts),
      [
        [2, 0, 0, 0, 0],
        [2, 1, 0, 0, 0],
      ],
    )
  }
})

test('empty, closed, review and blocking releases; waiting for verification is still open', () => {
  const done = { priority: 0, state: 3, owner: 0 }
  const low = { priority: 2, state: 0, owner: 1 }
  const high = { priority: 1, state: 2, owner: 0 }
  const urgent = { priority: 0, state: 1, owner: 2 }
  assert.equal(releaseRisk([]).risk, 'empty')
  assert.equal(releaseRisk([done]).risk, 'clear')
  assert.equal(releaseRisk([done, low]).risk, 'review')
  assert.equal(releaseRisk([high]).risk, 'blocked')
  assert.deepEqual(releaseRisk([done, low, high, urgent]), {
    risk: 'blocked',
    closed: 1,
    verifying: 1,
    unassigned: 1,
    p0: 1,
    p1: 1,
    blockers: [urgent, high],
  })
})
