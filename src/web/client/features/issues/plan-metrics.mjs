// @ts-check
/** @import { TestCase, Issue } from '../../../../shared/workspace-types.js' */
import { caseHistory, caseResults, testLinksOf } from '../../../../shared/defect-fields.mjs'

/** @param {number} count @param {number} total */
export function percent(count, total) {
  return (total ? +(count * 100 / total).toFixed(2) : 0) + '%'
}

/** @param {TestCase[]} cases */
export function planProgress(cases) {
  const counts = caseResults.map(() => 0)
  for (const item of cases) counts[item.result]++
  const total = cases.length
  const tested = total - counts[0]
  return { total, tested, counts, passRate: percent(counts[1], total) }
}

/** @param {TestCase[]} cases @param {number} days @param {number} [now] */
export function dailyExecution(cases, days, now = Date.now()) {
  const end = new Date(now)
  const dates = Array.from({ length: days }, (_, i) => {
    const date = new Date(end.getFullYear(), end.getMonth(), end.getDate() - days + i + 1)
    return { date, attempts: 0, executed: new Set() }
  })
  const index = new Map(dates.map((row) => [row.date.getTime(), row]))
  for (const item of cases) {
    for (const run of caseHistory(item)) {
      if (!run.result || run.legacy || run.executed > now) continue
      const row = index.get(new Date(run.executed).setHours(0, 0, 0, 0))
      if (!row) continue
      row.attempts++
      row.executed.add(item.id)
    }
  }
  return dates.map(({ date, attempts, executed }) => ({ date, attempts, cases: executed.size }))
}

/**
 * Only pass the current project's authorized plan and linked issues.
 * Assignment, latest outcome and recorded attempts are independent measures.
 * @param {TestCase[]} cases
 * @param {Issue[]} issues
 * @param {number} planId
 */
export function planBreakdown(cases, issues, planId) {
  /** @type {Map<number, { assigned: number, pending: number, latest: number, attempts: number }>} */
  const members = new Map()
  /** @type {Map<string, { cases: number, defects: number }>} */
  const modules = new Map()
  const moduleByCase = new Map()
  let attempts = 0
  let summaries = 0

  /** @param {number} id */
  function member(id) {
    const existing = members.get(id)
    if (existing) return existing
    const stats = { assigned: 0, pending: 0, latest: 0, attempts: 0 }
    members.set(id, stats)
    return stats
  }
  /** @param {string} name */
  function group(name) {
    const existing = modules.get(name)
    if (existing) return existing
    const stats = { cases: 0, defects: 0 }
    modules.set(name, stats)
    return stats
  }
  for (const item of cases) {
    moduleByCase.set(item.id, item.module)
    group(item.module).cases++
    const assigned = member(item.assignee ?? 0)
    assigned.assigned++
    if (!item.result) assigned.pending++
    else if (item.executor) member(item.executor).latest++

    for (const run of caseHistory(item)) {
      if (!run.result) continue
      if (run.legacy) summaries++
      else {
        attempts++
        member(run.executor).attempts++
      }
    }
  }
  for (const issue of issues) {
    const links = testLinksOf(issue).filter((l) => l.planId === planId)
    if (!links.length) continue
    const names = new Set(links.filter((l) => l.caseId).map((l) => moduleByCase.get(l.caseId) ?? ''))
    group(names.size > 1 ? '跨模块' : names.values().next().value ?? '').defects++
  }
  return { members, modules, attempts, summaries }
}
