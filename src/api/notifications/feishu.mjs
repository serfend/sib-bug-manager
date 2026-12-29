// @ts-check
/** @import { IssueEvent } from '../workspace/repository.js' */
/** @typedef {{ webhook: string; secret?: string; origin?: string; queue: string[]; busy: boolean }} Bot */
import { createHmac } from 'node:crypto'
import { setImmediate as defer, setTimeout as wait } from 'node:timers/promises'
import { httpOrigin } from '../../shared/http.mjs'
import { issueKey, statesFor } from '../../shared/workspace.mjs'

const hook = /^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9_-]{1,256}$/

/** @param {string} config */
function bindings(config) {
  const items = JSON.parse(config)
  if (!Array.isArray(items)) throw Error()
  const hooks = new Set()
  /** @type {Map<number, Bot>} */
  const projects = new Map()
  for (const item of items) {
    const { webhook, secret, origin, projects: ids } = item
    if (Object.keys(item).some((k) => !['webhook', 'secret', 'origin', 'projects'].includes(k)) ||
      typeof webhook !== 'string' || !hook.test(webhook) || hooks.has(webhook) ||
      !Array.isArray(ids) || !ids.length ||
      (secret !== undefined && (typeof secret !== 'string' || !/^[!-~]{1,256}$/.test(secret)))) throw Error()
    hooks.add(webhook)
    let base
    if (origin !== undefined) {
      if (typeof origin !== 'string' || origin.length > 512 || !origin.startsWith('https://')) throw Error()
      base = httpOrigin(origin)
      if (origin !== base && origin !== base + '/') throw Error()
    }
    const bot = { webhook, secret, origin: base, queue: [], busy: false }
    for (const id of ids) {
      if (!Number.isSafeInteger(id) || id <= 0 || projects.has(id)) throw Error()
      projects.set(id, bot)
    }
  }
  return projects
}

/** @param {IssueEvent} event @param {string} [origin] */
function line(event, origin) {
  // Only fixed labels and numeric IDs. Never forward activity text or request fields.
  const actions = []
  if (event.created) actions.push('新建缺陷')
  if (event.assignment === 'assign') actions.push('已指派')
  if (event.assignment === 'unassign') actions.push('取消指派')
  const { id, fromState, toState } = event
  if (fromState !== undefined && toState !== undefined) {
    const states = statesFor(event.workflow)
    actions.push('状态：' + states[fromState] + ' → ' + states[toState])
  }
  return issueKey(id) + ' ' + actions.join('，') + (origin ? ' ' + origin + '/team#' + id : '')
}

/** @param {string} text @param {string} [secret] */
function payload(text, secret) {
  const body = { msg_type: 'text', content: { text } }
  if (!secret) return body
  const timestamp = String(Math.floor(Date.now() / 1000))
  const sign = createHmac('sha256', timestamp + '\n' + secret).digest('base64')
  return { ...body, timestamp, sign }
}

/**
 * One dispatcher per server, never on an SSE subscriber or sync reader.
 * @param {string | undefined} config
 * @param {{ request?: typeof fetch; warn?: (message: string) => void; timeoutMs?: number; intervalMs?: number }} [options]
 */
export function createFeishuNotifier(config, {
  request = fetch, warn = console.warn, timeoutMs = 3000, intervalMs = 650,
} = {}) {
  if (!config) return
  /** @type {Map<number, Bot>} */
  let projects
  try {
    projects = bindings(config)
  } catch {
    warn('飞书通知：SIB_FEISHU_BOTS 配置无效，已停用')
    return
  }
  if (!projects.size) return
  const controller = new AbortController()
  const { signal } = controller
  const recent = new Set()

  /** @param {Bot} bot */
  async function drain(bot) {
    bot.busy = true
    try {
      await defer()
      while (!signal.aborted && bot.queue.length) {
        // At most 20 short lines (including bounded links), below Feishu's 20 KB limit.
        const text = bot.queue.splice(0, 20).join('\n')
        const timeout = AbortSignal.timeout(timeoutMs)
        try {
          const response = await request(bot.webhook, {
            method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, timeout]),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload(text, bot.secret)),
          })
          const result = await response.json()
          if (!response.ok || !result || typeof result !== 'object' || !('code' in result) || result.code !== 0)
            warn('飞书通知：机器人未确认成功')
        } catch {
          // The server may already have delivered the message. Never retry or log the error/URL.
          if (!signal.aborted) warn(timeout.aborted ? '飞书通知：请求超时' : '飞书通知：请求失败')
        }
        await wait(intervalMs, undefined, { signal, ref: false })
      }
    } catch {
      if (!signal.aborted) warn('飞书通知：发送中断')
    } finally {
      bot.busy = false
    }
  }

  /** @param {IssueEvent[]} events */
  function enqueue(events) {
    if (signal.aborted) return
    let dropped = false
    for (const event of events) {
      // Personal mentions are not group events and do not advance an issue's revision.
      if (event.mentioned) continue
      const bot = projects.get(event.project)
      if (!bot) continue
      const key = event.id + ':' + event.rev
      if (recent.has(key)) continue
      recent.add(key)
      if (recent.size > 1024) recent.delete(recent.values().next().value)
      if (bot.queue.length >= 200) {
        dropped = true
        continue
      }
      bot.queue.push(line(event, bot.origin))
      if (!bot.busy) void drain(bot)
    }
    if (dropped) warn('飞书通知：队列已满，已丢弃超量通知')
  }

  return { enqueue, close: () => controller.abort() }
}
