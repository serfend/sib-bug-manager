import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { clientIp } from '../http/client-info.mjs'
import { maskEvidenceLog } from '../../shared/step-evidence.mjs'
import { businessEvent } from './business.mjs'

const context = new AsyncLocalStorage()

function initiator(actor) {
  return { actor: actor?.id, name: actor?.name }
}

function output(args) {
  // Don't inspect arbitrary objects: driver errors, requests and mail transports can carry credentials.
  const text = args.slice(0, 16).map(value => {
    if (value instanceof Error) return value.name + ': ' + value.message
    if (value && typeof value === 'object') return '[对象]'
    return String(value)
  }).join(' ').slice(0, 4096)
  return maskEvidenceLog(text
    .replace(/\x1b\[[0-9;]*m/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/(?:\w+:\/\/)[^\s]+/gi, '[地址已遮盖]')
    .replace(/(?:sib_\w+|invite|code|验证码|授权码)["']?\s*[:=][^\n]*/gi, '[凭据已遮盖]'))
    .slice(0, 2048)
}

export function createSystemLogs(storage) {
  const pending = new Set()
  let closed = false
  let lastWarning = 0
  function failed() {
    if (Date.now() - lastWarning < 60000) return
    lastWarning = Date.now()
    process.stderr.write('SibTrack: 系统日志写入失败，请检查数据库。\n')
  }
  // Logging failures cannot turn a committed operation into a retry. Keep embedded writes synchronous.
  function append(row) {
    if (closed) return
    if (pending.size >= 256) return failed()
    try {
      const write = context.exit(() => storage.append({ time: Date.now(), ...row }))
      if (write) {
        pending.add(write)
        write.catch(failed).finally(() => pending.delete(write))
      }
    } catch { failed() }
  }
  function info(source, message) {
    append({ stream: 'operations', level: 'info', source, message })
  }
  // A process may serve multiple teams. Observe console output only inside this service's async scope.
  const scope = {}
  const unsubscribe = ['log', 'info', 'debug', 'warn', 'error'].map(method => {
    const events = channel('console.' + method)
    function capture(args) {
      const current = context.getStore()
      if (current?.scope !== scope) return
      try {
        append({ stream: 'operations', level: method === 'log' ? 'info' : method,
          source: 'console.' + method, message: output(args), ...current.origin,
          ...(current.req && initiator(current.req.sibActor)) })
      } catch { failed() }
    }
    events.subscribe(capture)
    return () => events.unsubscribe(capture)
  })
  function middleware(req, res, next) {
    const path = req.path.slice(1).replace(/\/$/, '').toLowerCase()
    const request = randomUUID()
    const origin = { request, ip: clientIp(req) }
    const current = { scope, origin, req }
    // Background work may log after the response. Keep its identity, not the request body or cookies.
    res.once('close', () => {
      Object.assign(origin, initiator(req.sibActor))
      current.req = undefined
    })
    const start = performance.now()
    res.once('finish', () => {
      try {
        const status = res.statusCode
        const duration = Math.round(performance.now() - start)
        const route = req.method + ' ' + (typeof req.route?.path === 'string' ? req.route.path : '/api')
        const trace = { request, status, duration, route, ...initiator(req.sibActor) }
        const event = businessEvent(path, req)
        if (event) {
          const [source, message, target] = event
          append({ stream: 'business', level: status < 400 ? 'success' : 'failed', source,
            message, target, ...trace })
        }
        if (status >= 400 || (duration >= 2000 && path !== 'events' && path !== 'admin/logs') ||
            (event && path.startsWith('admin/'))) {
          append({ stream: 'operations', level: status >= 500 ? 'error' : status >= 400 || duration >= 2000 ? 'warn' : 'info',
            source: 'HTTP', target: event?.[1], ip: origin.ip,
            message: [route, status, duration + ' ms'].join('  ') + (event ? ' · ' + event[1] : ''), ...trace })
        }
      } catch { failed() }
    })
    context.run(current, next)
  }
  return {
    run: work => context.run({ scope }, work),
    middleware, info,
    async list(query) {
      await Promise.allSettled(pending)
      return storage.list(query)
    },
    close() {
      closed = true
      for (const stop of unsubscribe) stop()
      if (pending.size) return Promise.allSettled(pending)
    },
  }
}
