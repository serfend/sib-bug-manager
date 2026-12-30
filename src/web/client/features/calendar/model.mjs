// @ts-check
/** @import { SavedSchedule } from '../../../../shared/calendar.mjs' */
/** @import { Issue, Member, Project } from '../../core/workspace.js' */
/** @import { JumpTarget } from '../../core/navigation.js' */
import { maxDate, minDate } from '../../../../shared/calendar.mjs'
import { workingDay } from '../../../../shared/holidays.mjs'
import { validDate } from '../../../../shared/defect-fields.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { hasAccess } from '../../../../shared/permissions.mjs'
import { acceptanceState, issueKey, statesFor } from '../../../../shared/workspace.mjs'

export const sources = { personal: '个人日程', issue: '缺陷', plan: '测试计划' }

/**
 * @typedef {keyof typeof sources} Source
 * @typedef {{
 *   key: string; title: string; start: string; end: string; time: string; finish: string
 *   source: Source; detail: string; done?: boolean; due?: string; code?: string
 *   personal?: SavedSchedule; target?: JumpTarget; project?: Project; mine?: boolean
 * }} Entry
 */

// Arithmetic is on date-only strings, not elapsed hours in a local time zone.
/** @param {string} day @param {number} offset */
export function addDays(day, offset) {
  const date = new Date(day)
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

/** @param {string} day */
export const clampDay = day => day < minDate ? minDate : day > maxDate ? maxDate : day
/** @param {string} day */
export const weekStart = day => addDays(day, -(new Date(day).getUTCDay() + 6) % 7)
/** @param {string} day @param {number} offset */
export function addMonths(day, offset) {
  const date = new Date(day)
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset + 1, 0))
  last.setUTCDate(Math.min(date.getUTCDate(), last.getUTCDate()))
  return last.toISOString().slice(0, 10)
}

/** @param {string} day */
export function calendarRange(day) {
  const first = day.slice(0, 7) + '-01'
  const last = addDays(addMonths(first, 1), -1)
  return { first, last, from: weekStart(first), to: addDays(last, 7) }
}

/** @param {SavedSchedule[]} events @param {string} from @param {string} to @param {import('../../../../shared/holidays.mjs').HolidayMap} [holidays] */
export function personalEntries(events, from, to, holidays = {}) {
  /** @type {Entry[]} */
  const entries = []
  for (const personal of events) {
    const { id, title, startDate, endDate, startTime, endTime, repeat, until, location } = personal
    const base = { title, time: startTime, finish: endTime, personal, detail: location }
    if (repeat === 'none') {
      // A midnight end belongs to the preceding day in the agenda as well as the grid.
      const end = endTime === '00:00' ? addDays(endDate, -1) : endDate
      if (end >= from && startDate <= to) entries.push({ ...base, key: id, source: 'personal', start: startDate, end })
      continue
    }
    for (let day = startDate > from ? startDate : from; day <= to && day <= until; day = addDays(day, 1)) {
      const weekday = new Date(day).getUTCDay()
      if (repeat === 'weekdays' && !workingDay(day, holidays)) continue
      if (repeat === 'weekly' && weekday !== new Date(startDate).getUTCDay()) continue
      if (repeat === 'monthly' && day.slice(-2) !== startDate.slice(-2)) continue
      entries.push({ ...base, key: id + ':' + day, source: 'personal', start: day, end: day })
    }
  }
  return entries
}

/** @param {string} [startDate] @param {string} [dueDate] */
function span(startDate, dueDate) {
  const start = startDate && validDate(startDate) ? startDate : ''
  const due = dueDate && validDate(dueDate) ? dueDate : ''
  return { start: start || due, end: due || start, due, time: '', finish: '' }
}

/** @param {Member} user @param {Project[]} projects @param {Issue[]} rows */
export function projectEntries(user, projects, rows) {
  const allowed = new Map(projects.filter(p => hasAccess(user, p.id)).map(p => [p.id, p]))
  /** @type {Entry[]} */
  const entries = []
  for (const issue of rows) {
    const project = allowed.get(issue.project)
    if (!project || issue.duplicateOf || (!issue.startDate && !issue.dueDate)) continue
    const range = span(issue.startDate, issue.dueDate)
    if (!range.start) continue
    entries.push({
      ...range, project, key: 'issue:' + issue.id, code: issueKey(issue.id), title: issue.title,
      source: 'issue', target: { kind: 'issue', id: issue.id }, done: issue.state === acceptanceState,
      detail: statesFor(issue.workflow ?? project.workflow)[issue.state],
      mine: ownerIds(issue).includes(user.id) || issue.tester === user.id || issue.reporter === user.id,
    })
  }
  for (const project of allowed.values()) {
    for (const plan of project.testPlans ?? []) {
      const info = plan.details
      if (!info) continue
      const range = span(info.startDate, info.dueDate)
      if (!range.start) continue
      entries.push({
        ...range, project, key: 'plan:' + project.id + ':' + plan.id, title: plan.name, source: 'plan',
        target: { kind: 'plan', project: project.id, plan: plan.id }, done: info.state === '已完成', detail: info.state,
        mine: info.owner === user.id || plan.cases.some(item => item.assignee === user.id),
      })
    }
  }
  return entries
}
