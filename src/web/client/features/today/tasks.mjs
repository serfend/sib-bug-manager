// @ts-check
/** @import { Issue, Member, Project } from '../../../../shared/workspace-types.js' */
/** @import { JumpTarget } from '../../core/navigation.js' */
import { validDate } from '../../../../shared/defect-fields.mjs'
import { canCollaborate, canWriteBaselines, canWriteIssues, canWriteTests, hasAccess } from '../../../../shared/permissions.mjs'
import { acceptanceState, moveBlocker, issueKey, statesFor } from '../../../../shared/workspace.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'

/**
 * @typedef {'owned' | 'verify' | 'test' | 'review'} Category
 * @typedef {{
 *   key: string; category: Category; target: JumpTarget; project: Project
 *   title: string; code: string; detail: string; contacts?: number[]
 *   priority?: number | null; due: string; days: number | null
 * }} Task
 * @typedef {{
 *   project: number; category: Category | 'all'; risk: 'overdue' | 'today' | 'all'
 *   query: string; page: number
 * }} Filters
 */

/** @param {Date} [date] */
export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-')
}

/** @param {Member} user @param {Project[]} projects @param {Issue[]} rows @param {string} [today] */
export function personalWork(user, projects, rows, today = localDay()) {
  const allowed = new Map(projects.filter((p) => hasAccess(user, p.id)).map((p) => [p.id, p]))
  /** @type {Map<string, Task>} */
  const tasks = new Map()
  const visible = [...allowed.values()]
  if (!canCollaborate(user)) return { projects: visible, tasks: [] }

  // Both strings are calendar dates. Subtract on a UTC scale to avoid 23/25-hour local days.
  const start = Date.parse(today)
  /** @param {string} [due] */
  function deadline(due) {
    if (!due || !validDate(due)) return { due: '', days: null }
    return { due, days: (Date.parse(due) - start) / 86400000 }
  }

  for (const issue of rows) {
    const project = allowed.get(issue.project)
    if (!project || issue.duplicateOf || issue.state === acceptanceState || !canWriteIssues(user, project.id)) continue
    const owners = ownerIds(issue)
    const mine = owners.includes(user.id)
    const workflow = issue.workflow ?? project.workflow
    // A missing plan needs attention and must not hide the verification task.
    const related = issue.state === 2 && (mine || issue.reporter === user.id || issue.tester === user.id)
    const blocker = related ? moveBlocker({ ...issue, workflow }, acceptanceState, user) : undefined
    const verify = related && (!blocker || blocker === 'plan')
    if (!mine && !verify) continue
    const key = issueKey(issue.id)
    tasks.set(key, {
      key, project, category: verify ? 'verify' : 'owned', target: { kind: 'issue', id: issue.id },
      title: issue.title, code: key, detail: statesFor(workflow)[issue.state] + (blocker === 'plan' ? ' · 待提交方案' : ''),
      contacts: verify ? owners : [issue.reporter], priority: issue.priority, ...deadline(issue.dueDate),
    })
  }
  for (const project of visible) {
    for (const plan of canWriteTests(user, project.id) ? project.testPlans ?? [] : []) {
      if (plan.details?.state === '已完成') continue
      const due = deadline(plan.details?.dueDate)
      for (const item of plan.cases) {
        if (item.assignee !== user.id || item.result !== 0) continue
        const key = ['case', project.id, plan.id, item.id].join(':')
        tasks.set(key, {
          key, project, category: 'test', target: { kind: 'plan', project: project.id, plan: plan.id, caseId: item.id },
          title: item.title, code: item.code, detail: plan.name, priority: item.priority, ...due,
        })
      }
    }
    if (!canWriteBaselines(user, project.id)) continue
    for (const b of project.baselines ?? []) {
      if (b.reviewer !== user.id || b.completed != null) continue
      const key = ['baseline', project.id, b.id].join(':')
      tasks.set(key, {
        key, project, category: 'review', target: { kind: 'baseline', project: project.id, baseline: b.id },
        title: b.name, code: '已评 ' + b.decisions.length + '/' + b.items.length, detail: b.planName,
        due: '', days: null,
      })
    }
  }
  const last = Number.MAX_SAFE_INTEGER
  const sorted = [...tasks.values()].sort((a, b) =>
    (a.days ?? last) - (b.days ?? last) || (a.priority ?? last) - (b.priority ?? last))
  return { projects: visible, tasks: sorted }
}

const pageSize = 40

/** @param {Task[]} tasks @param {Filters} filters @param {string} [locate] */
export function taskPage(tasks, filters, locate) {
  const { project, category, risk } = filters
  const query = filters.query.trim().toLowerCase()
  const counts = { all: 0, owned: 0, verify: 0, test: 0, review: 0 }
  const risks = { overdue: 0, today: 0 }
  const matches = tasks.filter((item) => {
    if (project && item.project.id !== project) return false
    if (query && ![item.title, item.code, item.detail, item.project.name].some((s) => s.toLowerCase().includes(query)))
      return false
    const bucket = item.days === 0 ? 'today' : item.days != null && item.days < 0 ? 'overdue' : null
    const inPeriod = risk === 'all' || risk === bucket
    if (inPeriod) {
      counts.all++
      counts[item.category]++
    }
    if (category !== 'all' && item.category !== category) return false
    if (bucket) risks[bucket]++
    return inPeriod
  })
  const total = matches.length
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const index = locate ? matches.findIndex((item) => item.key === locate) : -1
  const page = index < 0 ? Math.max(1, Math.min(filters.page, pages)) : Math.floor(index / pageSize) + 1
  return { counts, risks, total, page, pages, items: matches.slice((page - 1) * pageSize, page * pageSize) }
}
