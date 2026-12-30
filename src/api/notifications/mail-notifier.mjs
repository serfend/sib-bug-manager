// @ts-check
/** @import { IssueEvent } from '../workspace/repository.js' */
/** @typedef {{ email: string; assigned: boolean; mentioned: boolean; status: boolean }} Recipient */
/** @import { MailContext, ReminderScene } from '../../shared/mail-policies.mjs' */
/** @typedef {MailContext & { enabled: boolean; keyReady: boolean; hasPassword: boolean; revision: number;
 *  routing?: import('../../shared/mail-routing.mjs').MailRouting }} Settings */
/** @typedef {{ to: string; scene:ReminderScene; render(context:MailContext):{subject:string; text:string; html?:string} }} Message */
import { setImmediate as defer } from 'node:timers/promises'
import { acceptanceState, statesFor } from '../../shared/workspace.mjs'
import { assignedIds } from '../../shared/issue-owners.mjs'
import { defaultPolicies, reminderMail } from '../../shared/mail-policies.mjs'
import { defaultRouting, routeTarget } from '../../shared/mail-routing.mjs'

/** @param {IssueEvent} event @param {number} member @param {Recipient} recipient @param {Settings} settings */
function reminders(event, member, recipient, settings) {
  const { assigned, mentioned, status } = settings.policies ?? defaultPolicies
  /** @type {ReminderScene[]} */
  const actions = []
  if (recipient.assigned && assigned.enabled && assignedIds(event).includes(member) &&
    (assigned.trigger === 'all' || assigned.trigger === (event.created ? 'create' : 'change'))) actions.push('assigned')
  if (recipient.mentioned && mentioned.enabled && event.mentioned?.includes(member)) actions.push('mentioned')
  const { id, fromState, toState } = event
  if (recipient.status && status.enabled && fromState !== undefined && toState !== undefined &&
    (status.trigger === 'all' || (status.trigger === 'accept' ? toState : fromState) === acceptanceState)) {
    actions.push('status')
  }
  if (!actions.length) return []
  const states = statesFor(event.workflow)
  const issue = { id, from: fromState === undefined ? '' : states[fromState], to: toState === undefined ? '' : states[toState] }
  // Do not merge across explicitly different senders or pools.
  const groups = Map.groupBy(actions, scene => routeTarget(settings.routing ?? defaultRouting, scene))
  return Array.from(groups.values(), group => ({
    to: recipient.email, scene: group[0],
    /** @param {MailContext} context */
    render: context => reminderMail(group, context, issue),
  }))
}

/**
 * Only enqueue on the instance that committed the mutation. Resolve addresses,
 * project access and preferences at delivery time, never in the write transaction.
 * @param {{
 *   storage: { recipient(member: number, project: number): Promise<Recipient | undefined> }
 *   mail: { settings(): Promise<Settings>; send(message: Message, revision: number): Promise<void> }
 *   warn?: (message: string) => void
 * }} options
 */
export function createMailNotifier({ storage, mail, warn = console.warn }) {
  /** @type {{ event: IssueEvent; member: number }[]} */
  const queue = []
  const recent = new Set()
  let busy = false
  let closed = false

  async function drain() {
    busy = true
    await defer()
    while (!closed && queue.length) {
      const batch = queue.splice(0)
      let settings
      try {
        settings = await mail.settings()
      } catch {
        if (!closed) warn('邮件通知：无法读取系统配置')
        continue
      }
      if (!settings.enabled || !settings.keyReady || (!settings.hasPassword && !settings.routing?.accounts.some(a => a.enabled && a.hasPassword))) continue
      for (const { event, member } of batch) {
        if (closed) return
        try {
          const recipient = await storage.recipient(member, event.project)
          if (!recipient || closed) continue
          for (const message of reminders(event, member, recipient, settings)) {
            if (closed) return
            try {
              await mail.send(message, settings.revision)
            } catch {
              if (!closed) warn('邮件通知：投递失败')
            }
          }
        } catch {
          if (!closed) warn('邮件通知：无法读取收件人配置')
        }
      }
    }
    busy = false
  }

  /** @param {IssueEvent[]} events */
  function enqueue(events) {
    if (closed) return
    for (const event of events) {
      const recipients = new Set(event.mentioned ?? event.statusRecipients)
      for (const id of assignedIds(event)) recipients.add(id)
      if (!recipients.size) continue
      // Distinct comments can have the same revision, even in the same millisecond.
      if (!event.mentioned) {
        const key = event.id + ':' + event.rev
        if (recent.has(key)) continue
        recent.add(key)
        if (recent.size > 1024) recent.delete(recent.values().next().value)
      }
      for (const member of recipients) {
        if (queue.length >= 500) {
          warn('邮件通知：队列已满，已丢弃超量通知')
          return
        }
        queue.push({ event, member })
        if (!busy) void drain()
      }
    }
  }

  return { enqueue, close() { closed = true; queue.length = 0 } }
}
