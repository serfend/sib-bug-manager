/** @typedef {import('../../../../shared/workspace-types').Issue} Issue */
import { acceptanceState, statesFor, transitionsFor } from '../../../../shared/workspace.mjs'
import { changes } from './analytics.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'

export const hour = 3600000
export const bands = [
  { label: '1 小时内', max: hour, color: '#3973ee' },
  { label: '1–4 小时', max: 4 * hour, color: '#1cb7a0' },
  { label: '4–12 小时', max: 12 * hour, color: '#8c72dc' },
  { label: '12–24 小时', max: 24 * hour, color: '#f1aa40' },
  { label: '超过 24 小时', max: Infinity, color: '#ef6964' },
]

/**
 * @param {Issue[]} issues
 * @param {Record<number, string>} departments
 * @param {number} now
 */
export function responseRows(issues, departments, now) {
  const rows = []
  for (const issue of issues) {
    const { created, state, workflow = 'legacy' } = issue
    const states = statesFor(workflow)
    if (issue.duplicateOf || !Number.isFinite(created) || created > now || !states[state]) continue
    const history = changes(issue, states, workflow === 'legacy' ? undefined : transitionsFor(workflow))
      .filter((event) => event.time <= now)
    // A return to intake is not a new first response. Missing history is not a zero-duration sample.
    const first = history[0]
    const response = first?.from === 0 ? first.time - created : null
    const pending = !first && state === 0
    const last = history.at(-1)
    const completion = state === acceptanceState && last?.to === acceptanceState ? last.time - created : null
    // Count each issue once, using the first mapped owner in assignment order.
    const department = issue.department?.trim() || issue.transferDepartment ||
      ownerIds(issue).map((id) => departments[id]).find(Boolean) || ''
    rows.push({ issue, department, response, completion, wait: pending ? now - created : null,
      band: response === null ? -1 : bands.findIndex(({ max }) => response <= max) })
  }
  return rows
}

/** @typedef {ReturnType<typeof responseRows>[number]} ResponseRow */

/** @param {number[]} values */
const mean = (values) => values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null

/** @param {ResponseRow[]} rows @param {number} target */
export function summarize(rows, target) {
  const times = []
  const completions = []
  const counts = bands.map(() => 0)
  let met = 0, pending = 0, overdue = 0, longest = 0
  for (const { response, completion, wait, band } of rows) {
    if (response !== null) {
      times.push(response)
      counts[band]++
      if (response <= target) met++
    } else if (wait !== null) {
      pending++
      longest = Math.max(longest, wait)
      if (wait > target) overdue++
    }
    if (completion !== null) completions.push(completion)
  }
  times.sort((a, b) => a - b)
  const responded = times.length
  const assessed = responded + overdue
  const middle = Math.floor(responded / 2)
  return {
    total: rows.length, responded, pending, overdue, longest: pending ? longest : null,
    unknown: rows.length - responded - pending, met, assessed, rate: assessed ? met / assessed : null,
    average: mean(times), p90: times[Math.ceil(responded * 0.9) - 1] ?? null,
    median: responded ? (times[middle] + times[Math.floor((responded - 1) / 2)]) / 2 : null,
    closed: completions.length, meanClose: mean(completions), counts,
  }
}

/** @param {ResponseRow[]} rows @param {number} target */
export function byDepartment(rows, target) {
  /** @type {Map<string, ResponseRow[]>} */
  const groups = new Map()
  for (const row of rows) {
    const group = groups.get(row.department) ?? []
    group.push(row)
    groups.set(row.department, group)
  }
  return Array.from(groups, ([department, items]) => ({ department, ...summarize(items, target) }))
}
