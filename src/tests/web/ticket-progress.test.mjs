import test from 'node:test'
import assert from 'node:assert/strict'
import { elapsed, ticketPath, ticketRecords } from '../../web/client/features/issues/ticket-flow.mjs'

function issue(workflow, ...states) {
  return {
    workflow, created: 100, reporter: 1, state: states.at(-1) ?? 0,
    history: [{ user: 1, time: 100, action: '创建了缺陷' }, ...states.map((toState, i) => ({
      fromState: states[i - 1] ?? 0, toState, time: 200 + 100 * i, user: 2,
    }))],
  }
}

test('returns reset the current pass without losing handovers, verification or previous passes', () => {
  const returned = issue(undefined, 1, 2, 1)
  returned.history.push({ time: 500, flowOwners: [] }, { time: 600, text: '评论' }, { time: 700, archivedPlan: {} })
  assert.deepEqual(ticketPath(returned).map(s => s.time), [100, 400, undefined, undefined])
  assert.deepEqual(ticketRecords(returned).map(s => s.time), [100, 200, 300, 400, 500, 700])
  const reopened = issue('legacy', 1, 2, 3, 0)
  assert.deepEqual(ticketPath(reopened).map(s => s.time), [500, undefined, undefined, undefined])
  assert.equal(elapsed(0, 60 * 61 * 1000), '1 小时 1 分')
  assert.equal(elapsed(0, 25 * 3600 * 1000), '1 天 1 小时')
})

test('branches, skipped steps and optional release are different from completed work', () => {
  const paused = ticketPath(issue('legacy', 1, 4))
  assert.deepEqual(paused.map(s => s.label), ['待处理', '处理中', '挂起', '待验证', '已关闭'])
  assert.deepEqual(ticketPath(issue('legacy', 1, 4, 1)).map(s => s.time), [100, 400, undefined, undefined])
  const path = (...states) => ticketPath(issue('scrum', ...states))
  assert.deepEqual(path(1, 7).map(s => s.label), ['新提交', '处理中', '挂起', '已修复', '已发布', '关闭'])
  assert.deepEqual(path(7, 6).filter(s => s.phase === 'current').map(s => s.label), ['已拒绝'])
  assert.deepEqual(path(1, 2, 5).map(s => s.phase), ['done', 'done', 'done', 'current', 'future'])
  assert.deepEqual(path(2, 3).map(s => s.phase), ['done', 'skipped', 'done', 'skipped', 'current'])
  const kanban = ticketPath(issue('kanban', 1, 2, 3, 4, 2))
  assert.deepEqual(kanban.map(s => s.label), ['重新打开', '处理中', '已修复', '已发布'])
  assert.deepEqual(kanban.map(s => s.phase), ['done', 'skipped', 'current', 'future'])
})
