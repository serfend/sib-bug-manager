// @ts-check
/** @import { Issue, Project } from '../../../../shared/workspace-types.js' */
/** @import { JumpTarget } from '../../core/navigation.js' */
import { caseHistory, caseResults } from '../../../../shared/defect-fields.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { localDay } from '../today/tasks.mjs'

/**
 * @typedef {'issue' | 'test' | 'review'} UsageKind
 * @typedef {{ kind: UsageKind, time: number, project: number, action: string, title: string, target: JumpTarget }} Usage
 */

/** @param {number} user @param {Map<number, Project>} visible @param {Issue[]} rows @param {string} today */
export function personalUsage(user, visible, rows, today) {
  /** @type {Map<string, Usage[]>} */
  const days = new Map()
  const years = new Set([today.slice(0, 4)])
  /** @param {Usage} entry */
  function add(entry) {
    const day = localDay(new Date(entry.time))
    if (day > today || !Number.isFinite(entry.time)) return
    years.add(day.slice(0, 4))
    if (!days.has(day)) days.set(day, [])
    days.get(day)?.push(entry)
  }

  for (const issue of rows) {
    if (!visible.has(issue.project)) continue
    for (const event of issue.history) {
      // Automatic suspension reminders are stored under the reporter's ID.
      if (event.user !== user || event.wake) continue
      add({
        kind: 'issue', time: event.time, project: issue.project, target: { kind: 'issue', id: issue.id },
        action: event.action || (event.text ? '评论了缺陷' : '更新了缺陷'),
        title: issueKey(issue.id) + ' · ' + issue.title,
      })
    }
  }
  for (const project of visible.values()) {
    for (const plan of project.testPlans ?? []) {
      for (const item of plan.cases) {
        for (const run of caseHistory(item)) {
          // An imported run's executor is the importer, not necessarily the tester.
          if (run.executor !== user || run.imported) continue
          add({
            kind: 'test', time: run.executed, project: project.id,
            action: run.result ? '执行用例 · ' + caseResults[run.result] : '重置用例',
            title: item.code + ' · ' + item.title,
            target: { kind: 'plan', project: project.id, plan: plan.id, caseId: item.id },
          })
        }
      }
    }
    for (const baseline of project.baselines ?? []) {
      /** @type {Omit<Usage, 'time' | 'action'>} */
      const common = {
        kind: 'review', project: project.id, title: baseline.name,
        target: { kind: 'baseline', project: project.id, baseline: baseline.id },
      }
      if (baseline.owner === user) add({ ...common, time: baseline.created, action: '创建了基线' })
      for (const decision of baseline.decisions) {
        if (decision.user === user) add({
          ...common, time: decision.time, action: '评审用例 · ' + decision.result,
          title: baseline.name + ' · #' + decision.sourceId,
        })
      }
      if (baseline.reviewer === user && baseline.completed != null)
        add({ ...common, time: baseline.completed, action: '完成基线评审' })
    }
  }
  return { days, years: Array.from(years).sort().reverse() }
}

/** @param {number} count */
export function heatLevel(count) {
  return count >= 8 ? 4 : count >= 4 ? 3 : count >= 2 ? 2 : count
}

/**
 * @param {Map<string, Usage[]>} usage
 * @param {string} today
 * @param {string} year
 * @param {'all' | UsageKind} kind
 */
export function usageCalendar(usage, today, year, kind) {
  // Only date keys use UTC arithmetic. Activity timestamps have already been grouped in local time.
  const dayMs = 86400000
  const start = year ? Date.parse(year + '-01-01') : Date.parse(today) - 364 * dayMs
  const end = Date.parse(year ? year + '-12-31' : today)
  const offset = (new Date(start).getUTCDay() + 6) % 7
  const weeks = Math.ceil((offset + (end - start) / dayMs + 1) / 7)
  const days = []
  const months = []
  let total = 0, active = 0, streak = 0, longest = 0, peak = 0
  for (let time = start, slot = offset; time <= end; time += dayMs, slot++) {
    const day = new Date(time).toISOString().slice(0, 10)
    const week = Math.floor(slot / 7)
    const weekday = slot % 7
    const entries = usage.get(day) ?? []
    const items = kind === 'all' ? entries : entries.filter((item) => item.kind === kind)
    if (items.length) {
      total += items.length
      active++
      longest = Math.max(longest, ++streak)
      peak = Math.max(peak, items.length)
    } else streak = 0
    days.push({ day, week, weekday, items })
    // Anchor the label to the first Monday, skipping narrow partial months at the edges.
    if ((!weekday && Number(day.slice(8)) <= 7 || time === start && Number(day.slice(8)) <= 14) &&
        weeks - week >= 2 && months.at(-1)?.month !== day.slice(5, 7))
      months.push({ week, month: day.slice(5, 7) })
  }
  return { days, weeks, months, total, active, longest, peak }
}
