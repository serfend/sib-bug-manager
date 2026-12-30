// @ts-check
/** @import { Issue, Activity } from '../../../../shared/workspace-types.js' */
import { acceptanceState, statesFor, workflowPath } from '../../../../shared/workspace.mjs'

/** @param {Issue} issue */
export function ticketPath(issue) {
  const { state, workflow, created, history } = issue
  const main = workflowPath(workflow)
  const labels = statesFor(workflow)
  const reopened = labels.indexOf('重新打开')
  const visits = new Map([[0, created]])
  // A return invalidates later milestones, not the audit trail. A reopened
  // ticket starts a new pass; an optional release must never imply acceptance.
  for (const { fromState, toState, time } of history) {
    if (toState == null || !labels[toState]) continue
    if (toState === reopened || toState === 0 || fromState === acceptanceState) visits.clear()
    const index = main.indexOf(toState)
    if (index >= 0) {
      for (let k = index + 1; k < main.length; k++) visits.delete(main[k])
    }
    visits.set(toState, time)
  }
  if (visits.has(reopened)) main[0] = reopened
  if (!main.includes(state)) {
    // Rejection and suspension are detours, not later steps on the main path.
    const last = main.reduce((index, id, k) => visits.has(id) ? k : index, -1)
    main.splice(last + 1, 0, state)
  }
  const current = main.indexOf(state)
  return main.map((id, index) => ({
    id, label: labels[id], time: visits.get(id),
    phase: index === current ? 'current' : index > current ? 'future' : visits.has(id) ? 'done' : 'skipped',
  }))
}

/** @param {Issue} issue */
export function ticketRecords(issue) {
  const first = issue.history[0]
  const creation = first?.time === issue.created && first.user === issue.reporter &&
    first.toState == null && first.action?.startsWith('创建了缺陷')
  /** @type {Activity[]} */
  const records = [creation ? first : { user: issue.reporter, time: issue.created }]
  for (const event of issue.history) {
    if (event === records[0]) continue
    // Older removals have no assignment recipient and only a localized action.
    if (event.toState != null || event.archivedPlan || event.assignedTo || event.flowOwners || event.flowDepartment != null ||
        event.action?.includes('将负责人修改为 ')) records.push(event)
  }
  return records
}

/** @param {number} start @param {number} end */
export function elapsed(start, end) {
  const minutes = Math.floor(Math.max(0, end - start) / 60000)
  if (minutes < 1) return '不足 1 分钟'
  if (minutes < 60) return minutes + ' 分钟'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours + ' 小时' + (minutes % 60 ? ' ' + minutes % 60 + ' 分' : '')
  return Math.floor(hours / 24) + ' 天' + (hours % 24 ? ' ' + hours % 24 + ' 小时' : '')
}
