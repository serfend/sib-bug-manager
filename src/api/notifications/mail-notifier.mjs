// @ts-check
/** @import { IssueEvent } from '../workspace/repository.js' */
/** @typedef {{ email: string; assigned: boolean; mentioned: boolean; status: boolean }} Recipient */
/** @typedef {{ enabled: boolean; keyReady: boolean; hasPassword: boolean; origin: string; revision: number }} Settings */
/** @typedef {{ to: string; subject: string; text: string }} Message */
import { setImmediate as defer } from 'node:timers/promises'
import { issueKey, statesFor } from '../../shared/workspace.mjs'
import { assignedIds } from '../../shared/issue-owners.mjs'

/** @param {IssueEvent} event @param {number} member @param {Recipient} recipient @param {string} origin */
function reminder(event, member, recipient, origin) {
  const actions = []
  if (recipient.assigned && assignedIds(event).includes(member)) actions.push('已指派给你')
  if (recipient.mentioned && event.mentioned) actions.push('评论中提到了你')
  const { id, fromState, toState } = event
  if (recipient.status && fromState !== undefined && toState !== undefined) {
    const states = statesFor(event.workflow)
    actions.push('状态：' + states[fromState] + ' → ' + states[toState])
  }
  if (!actions.length) return
  const summary = issueKey(id) + ' ' + actions.join('，')
  return {
    to: recipient.email,
    subject: 'SibTrack · ' + summary,
    text: summary + (origin ? '\n\n查看缺陷：' + origin + '/team#' + id : ''),
  }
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
      if (!settings.enabled || !settings.keyReady || !settings.hasPassword) continue
      for (const { event, member } of batch) {
        if (closed) return
        try {
          const recipient = await storage.recipient(member, event.project)
          if (!recipient || closed) continue
          const message = reminder(event, member, recipient, settings.origin)
          if (message) await mail.send(message, settings.revision)
        } catch {
          // SMTP may have accepted a message before a connection error. Do not
          // retry or log the server response, which can contain recipient data.
          if (!closed) warn('邮件通知：投递失败')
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
