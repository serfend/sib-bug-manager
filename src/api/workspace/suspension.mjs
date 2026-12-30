// @ts-check
/** @import { Issue, Member, Suspension } from '../../shared/workspace-types.js' */
import { hasAccess } from '../../shared/permissions.mjs'
import { ownerIds } from '../../shared/issue-owners.mjs'
import { defaultReminderDays, reminderError, reminderTime } from '../../shared/suspension.mjs'
import { suspensionState } from '../../shared/workspace.mjs'
import { check } from './workspace-rules.mjs'

/** @param {Suspension} plan */
function schedule(plan) {
  if (plan.pending.length) plan.next = reminderTime(plan.since, plan.pending[0])
  else delete plan.next
}

/** @param {Issue} issue @param {number} previous @param {number[] | undefined} days @param {number} now */
export function updateSuspension(issue, previous, days, now) {
  const suspended = suspensionState(issue.workflow)
  if (issue.state !== suspended) {
    check(days === undefined, '仅挂起的缺陷可设置提醒')
    if (previous === suspended) delete issue.suspension
    return ''
  }
  const entering = previous !== suspended
  if (!entering && days === undefined) return ''
  const old = entering ? undefined : issue.suspension
  const since = old?.since ?? now
  const pending = days === undefined ? [...defaultReminderDays] : days
  const error = reminderError(pending, since, now)
  check(!error, error)
  if (old && JSON.stringify(old.pending) === JSON.stringify(pending)) return ''
  issue.suspension = { since, pending: [...pending], sent: old?.sent ?? [] }
  schedule(issue.suspension)
  if (days === undefined) return ''
  return pending.length ? '设置挂起提醒：第 ' + pending.join('、') + ' 天' : '关闭挂起提醒'
}

/** Append every missed notification while holding the same lock as an ordinary edit.
 * @param {Issue} issue @param {Member[]} members @param {number} now */
export function deliverReminders(issue, members, now) {
  const plan = issue.suspension
  if (issue.duplicateOf || issue.state !== suspensionState(issue.workflow) || !plan?.pending.length) return false
  const available = new Set(members.filter(m => hasAccess(m, issue.project)).map(m => m.id))
  const recipients = ownerIds(issue).filter(id => available.has(id))
  if (!recipients.length && available.has(issue.reporter)) recipients.push(issue.reporter)
  let delivered = false
  while (plan.pending.length && reminderTime(plan.since, plan.pending[0]) <= now) {
    const day = plan.pending[0]
    plan.pending.shift()
    plan.sent.push(day)
    // History requires a member FK. The wake marker identifies a system event even for the reporter.
    issue.history.push({ user: issue.reporter, time: now, wake: { day, recipients },
      action: '挂起提醒 · 第 ' + day + ' 天，请确认是否恢复处理' })
    delivered = true
  }
  if (delivered) schedule(plan)
  return delivered
}
