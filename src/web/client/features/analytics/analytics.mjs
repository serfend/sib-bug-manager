import { statesFor, transitionsFor } from '../../../../shared/workspace.mjs'

// Construct calendar boundaries in local time. Consecutive midnights need not be 24 hours apart.
export function dayStart(time, offset = 0) {
  const date = new Date(time)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime()
}

const oldActions = new Map([
  ['开始处理', [0, 1]],
  ['提交验证', [1, 2]],
  ['验证通过，关闭了缺陷', [2, 3]],
  ['验证通过', [2, 3]],
  ['验证未通过', [2, 1]],
  ['重新打开', [3, 0]],
])

function transition({ fromState, toState, action }, states, edges) {
  if (Number.isInteger(fromState) && states[fromState] && Number.isInteger(toState) && states[toState]) {
    if (edges && !edges[fromState].includes(toState)) return
    return [fromState, toState]
  }
  // Only legacy history predates structured events. Its text implies a four-state graph.
  if (edges || !action) return
  const seed = oldActions.get(action)
  if (seed) return seed
  // A legacy edit can contain several field changes and an automatic assignment.
  const match =
    /(?:^|，)将状态修改为\s*(待处理|处理中|待验证|已关闭)(?:（(重新打开|验证未通过)）)?(?=，|$)/.exec(action)
  if (!match) return
  const to = states.indexOf(match[1])
  const from = match[2] === '重新打开' ? 3 : match[2] === '验证未通过' ? 2 : [1, 0, 1, 2][to]
  return [from, to]
}

/**
 * @param {import('../../../../shared/workspace-types').Issue} issue
 * @param {string[]} states
 * @param {number[][]} [edges]
 */
export function changes(issue, states, edges) {
  const result = []
  for (const event of issue.history ?? []) {
    if (!Number.isFinite(event.time) || event.time < issue.created) continue
    const pair = transition(event, states, edges)
    if (pair && pair[0] !== pair[1]) result.push({ time: event.time, from: pair[0], to: pair[1] })
  }
  return result.sort((a, b) => a.time - b.time)
}

/**
 * @param {import('../../../../shared/workspace-types').Issue[]} issues
 * @param {number} [length]
 * @param {number} [now]
 * @param {import('../../../../shared/workspace-types').WorkflowKey} [workflow]
 */
export function analyze(issues, length = 14, now = Date.now(), workflow = issues[0]?.workflow ?? 'legacy') {
  const states = statesFor(workflow)
  const legacy = workflow === 'legacy'
  const edges = legacy ? undefined : transitionsFor(workflow)
  const rejectedState = workflow === 'kanban' ? 5 : 6
  const days = Array.from({ length }, (_, i) => ({
    time: dayStart(now, i + 1 - length),
    counts: states.map(() => 0),
    total: 0,
    created: 0,
    closed: 0,
    reopened: 0,
    rejected: 0,
  }))
  const first = days[0]
  const last = days[length - 1]
  const byDay = new Map(days.map((day) => [day.time, day]))
  const bucket = (time) => (time < first.time ? first : byDay.get(dayStart(time)))
  let elapsed = 0

  // Accumulate changes rather than rescanning the entire project for every day.
  // Pre-window changes establish the opening balance but are not period activity.
  for (const issue of issues) {
    // Recompute this cohort with today's grouping. A merge is not a closure.
    if (issue.duplicateOf) continue
    if (!Number.isFinite(issue.created) || issue.created > now) continue
    if (!Number.isInteger(issue.state) || !states[issue.state]) continue
    const events = changes(issue, states, edges)
    let state = events[0]?.from ?? issue.state
    let started = issue.created
    const birth = bucket(started)
    birth.counts[state]++
    if (started >= first.time) birth.created++
    for (const { from, to, time } of events) {
      if (time > now) break
      const day = bucket(time)
      day.counts[state]--
      day.counts[to]++
      state = to
      if (from === 3) started = time
      if (time < first.time) continue
      // Leaving completion starts a new cycle, but only entry into "reopened"
      // counts as a reopen in templates with an explicit reopened state.
      if (legacy ? from === 3 : to === 4) day.reopened++
      if (legacy ? from === 2 && to === 1 : to === rejectedState) day.rejected++
      if (to === 3) {
        day.closed++
        elapsed += time - started
      }
    }
    // The live record is authoritative for incomplete legacy histories. Never
    // infer a closure (or its duration) from an unrelated updated timestamp.
    if (state !== issue.state && !(events.at(-1)?.time > now)) {
      last.counts[state]--
      last.counts[issue.state]++
    }
  }
  let created = 0,
    closed = 0,
    reopened = 0,
    rejected = 0
  for (const [index, day] of days.entries()) {
    if (index) day.counts = day.counts.map((n, i) => n + days[index - 1].counts[i])
    day.total = day.counts.reduce((sum, n) => sum + n, 0)
    created += day.created
    closed += day.closed
    reopened += day.reopened
    rejected += day.rejected
  }
  return {
    days,
    created,
    closed,
    reopened,
    rejected,
    meanClose: closed ? elapsed / closed : null,
    passRate: legacy && closed + rejected ? closed / (closed + rejected) : null,
    completionRate: last.total ? last.counts[3] / last.total : null,
  }
}

/** @param {import('../../../../shared/workspace-types').Issue[]} issues */
export function releaseRisk(issues) {
  const independent = issues.filter((issue) => !issue.duplicateOf)
  const active = independent.filter((issue) => issue.state !== 3)
  const blockers = active
    .filter((issue) => issue.priority <= 1)
    .sort((a, b) => a.priority - b.priority || b.updated - a.updated)
  const p0 = blockers.filter((issue) => issue.priority === 0).length
  return {
    risk: !independent.length ? 'empty' : blockers.length ? 'blocked' : active.length ? 'review' : 'clear',
    closed: independent.length - active.length,
    verifying: active.filter((issue) => issue.state === 2).length,
    unassigned: active.filter((issue) => !issue.owner).length,
    p0,
    p1: blockers.length - p0,
    blockers,
  }
}
