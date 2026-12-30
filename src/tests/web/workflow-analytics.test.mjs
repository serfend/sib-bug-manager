import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze, releaseRisk } from '../../web/client/features/analytics/analytics.mjs'

const at = (day) => new Date(2026, 0, day, 12).getTime()
const event = (day, fromState, toState) => ({ time: at(day), fromState, toState })

// D07 edges in v1 storage order. In both templates slot 3 is the acceptance gate.
const eight = [
  [1, 2, 3, 6, 7], [2, 3, 7], [1, 3, 4, 5], [0, 1, 2, 4, 5, 6, 7],
  [1, 2, 3], [3, 4], [3, 4], [1, 2, 3, 4, 5, 6],
]
const seven = [[1, 2, 5, 6], [2, 6], [1, 3, 4], [4], [1, 2], [4], [1, 2, 3, 4, 5]]

for (const [workflow, matrix, rejected] of [
  ['scrum', eight, 6], ['waterfall', eight, 6], ['hybrid', eight, 6], ['kanban', seven, 5],
]) {
  test(workflow + ' replays only legal structured transitions and keeps zero-count slots', () => {
    const empty = analyze([], 3, at(3), workflow)
    for (const day of empty.days) assert.deepEqual(day.counts, matrix.map(() => 0))
    assert.equal(empty.completionRate, null)
    for (const [from, targets] of matrix.entries()) {
      for (const to of matrix.keys()) {
        const legal = targets.includes(to)
        const current = legal ? to : from
        const issue = { workflow, created: at(1), state: current, history: [event(2, from, to)] }
        const result = analyze([issue], 3, at(3))
        const message = workflow + ' ' + from + ' -> ' + to
        assert.deepEqual(result.days.map((day) => day.counts),
          [from, current, current].map((state) => matrix.map((_, i) => Number(i === state))), message)
        assert.equal(result.closed, Number(legal && to === 3), message)
        assert.equal(result.reopened, Number(legal && to === 4), message)
        assert.equal(result.rejected, Number(legal && to === rejected), message)
        assert.equal(result.passRate, null, message)
        assert.equal(result.completionRate, Number(current === 3), message)
      }
    }
  })

  test(workflow + ' treats every state except slot 3 as unfinished in release review', () => {
    const issues = matrix.map((_, state) => ({ workflow, state, owner: 0, priority: state % 2, updated: state }))
    const report = releaseRisk(issues)
    assert.equal(report.risk, 'blocked')
    assert.equal(report.verifying, 1)
    assert.equal(report.unassigned, matrix.length - 1)
    assert.equal(report.closed, 1)
    assert.deepEqual(report.blockers.map((issue) => issue.state).sort(), [...matrix.keys()].filter((i) => i !== 3))
    assert.equal(releaseRisk([issues[3]]).risk, 'clear')
    assert.equal(releaseRisk([{ ...issues.at(-1), priority: 2 }]).risk, 'review')
  })
}

test('pilot events do not inherit four-state actions or create out-of-bounds counts', () => {
  const issue = {
    state: 6, created: at(1),
    history: [
      { time: at(1), action: '验证通过' },
      { time: at(2), action: '将状态修改为 待处理（重新打开）' },
      { ...event(2, 9, 3), action: '验证未通过' },
      event(2, '2', 3), event(2, 0, 7), event(2, 6, -1),
    ],
  }
  const result = analyze([issue], 3, at(3), 'kanban')
  assert.deepEqual([result.closed, result.reopened, result.rejected], [0, 0, 0])
  for (const day of result.days) assert.deepEqual(day.counts, [0, 0, 0, 0, 0, 0, 1])
  assert.equal(analyze([{ ...issue, state: 7 }], 1, at(3), 'kanban').days[0].total, 0)
})

test('leaving completion restarts elapsed time without fabricating a reopen or verification outcome', () => {
  const issue = {
    workflow: 'scrum', created: at(1), state: 3,
    history: [event(2, 0, 3), event(3, 3, 7), event(4, 7, 2), event(5, 2, 1), event(6, 1, 3)],
  }
  const result = analyze([issue, { workflow: 'scrum', created: at(1), state: 5 }], 3, at(6))
  assert.equal(result.meanClose, at(6) - at(3))
  assert.deepEqual([result.closed, result.reopened, result.rejected], [1, 0, 0])
  assert.equal(result.completionRate, 0.5)
  assert.equal(result.passRate, null)
})

test('explicit legacy workflow and implicit legacy history preserve verification metrics', () => {
  const issue = { created: at(1), state: 3, history: [
    { time: at(2), action: '验证未通过' }, { time: at(2), action: '提交验证' },
    { time: at(3), action: '验证通过' },
  ] }
  const legacy = analyze([issue], 3, at(3))
  assert.deepEqual(analyze([issue], 3, at(3), 'legacy'), legacy)
  assert.equal(legacy.passRate, 0.5)
  assert.deepEqual(legacy.days.at(-1).counts, [0, 0, 0, 1, 0])
})
