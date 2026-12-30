import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import express from 'express'
import { attachmentKindHeader } from '../shared/attachments.mjs'
import { httpOrigin } from '../shared/http.mjs'
import { openStore } from './store.mjs'
import { mountWorkspace } from './workspace-host.mjs'
import { mailKey } from './notifications/mail-key.mjs'
import { createFeishuNotifier } from './notifications/feishu.mjs'
import { sqliteLogs } from './logs/storage.mjs'
import { createSystemLogs } from './logs/system-logs.mjs'

export async function startService({
  filename,
  port,
  host = '127.0.0.1',
  allowedOrigins = '',
  proxyHops = Number(process.env.SIB_TRUST_PROXY_HOPS || 0),
  frontend,
  teamPostgresUrl,
  teamEventTransport,
  issueNotifications,
  feishuBots,
  mailKeyHex = process.env.SIB_MAIL_KEY,
  sendMail,
  holidayFetch,
}) {
  const origins = new Set(allowedOrigins.split(',').map((s) => s.trim()).filter(Boolean).map(httpOrigin))
  const app = express()
  if (!Number.isSafeInteger(proxyHops) || proxyHops < 0) throw Error('SIB_TRUST_PROXY_HOPS 必须是非负整数')
  if (proxyHops) app.set('trust proxy', proxyHops)
  if (frontend?.maintenance) app.use((req, res, next) => {
    if (!frontend.maintenance || req.method === 'GET' && ['/api/health', '/version.json'].includes(req.path))
      return next()
    res.status(503).set('Retry-After', '2').json({ message: '服务端正在升级，请稍后重试。' })
  })
  app.use(['/api', '/team/api'], (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    res.vary('Origin')
    const origin = req.headers.origin
    // TLS can terminate at a reverse proxy that preserves the public Host.
    if (!origin || origin === 'http://' + req.headers.host || origin === 'https://' + req.headers.host)
      return next()
    if (!origins.has(origin)) return res.sendStatus(403)
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
    })
    // Browsers send the preflight without the team session cookie.
    if (req.method === 'OPTIONS') {
      res.set({
        'Access-Control-Allow-Methods': 'GET, POST, DELETE',
        'Access-Control-Allow-Headers': 'Content-Type, X-Sib-Actor, X-Sib-Filename, ' + attachmentKindHeader,
      })
      return res.status(204).end()
    }
    next()
  })
  app.use('/team/api', (req, res, next) => logs.middleware(req, res, next))
  // A full 50-step case can exceed 128 KB with multi-byte descriptions and expectations.
  app.post('/team/api/changes', express.json({ limit: '640kb' }))
  const parseJson = express.json({ limit: '128kb' })
  // Defer larger payloads until after authentication.
  app.use((req, res, next) => req.method === 'POST' && /^\/team\/api\/(moments|test-data\/(preview|import))\/?$/i.test(req.path)
    ? next() : parseJson(req, res, next))
  app.get('/api/health', (_, res) =>
    res.json({ service: 'SibTrack', protocol: 1, teamOnly: true, frontend: !!frontend }),
  )
  const usePostgres = teamPostgresUrl !== undefined
  if (teamEventTransport && (!usePostgres || typeof teamEventTransport.listen !== 'function' ||
    typeof teamEventTransport.publish !== 'function')) throw Error('团队事件分发需要 PostgreSQL 和有效的监听与发布接口')
  // Keep the existing team filename. Never open the unsuffixed legacy database.
  const teamFile = filename === ':memory:' ? filename : filename + '.team'
  if (!usePostgres && teamFile !== ':memory:') mkdirSync(dirname(teamFile), { recursive: true })
  const store = usePostgres
    ? await (await import('./postgres/store.mjs')).openTeamPostgres(teamPostgresUrl)
    : openStore(teamFile)
  let workspace, logs
  try {
    logs = createSystemLogs(store.logs ?? sqliteLogs(store.db))
    logs.info('数据库', (usePostgres ? 'PostgreSQL' : 'SQLite') + ' 团队库已连接')
    workspace = await logs.run(() => {
      const notifier = issueNotifications ?? createFeishuNotifier(feishuBots)
      return mountWorkspace(app, store, teamEventTransport, notifier, frontend?.updates, {
        logs, key: mailKey(usePostgres ? undefined : teamFile, mailKeyHex), send: sendMail,
        relay: { filename: teamFile, host, logs },
        syncHolidays: teamFile !== ':memory:' || !!holidayFetch, holidayFetch,
        directory: usePostgres || teamFile === ':memory:' ? process.cwd() : dirname(teamFile),
      })
    })
  } catch (error) {
    await logs?.close()
    await store.close()
    throw error
  }
  // Older clients use this response to switch to authenticated routes.
  app.use('/api', (_, res) => res.status(401).json({ teamOnly: true }))
  app.use('/team/api', (_, res) => res.sendStatus(404))
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error)
    if (!error.status) console.error(error)
    const message = error.type
      ? '请求格式或大小不正确'
      : error.status
        ? error.message
        : '保存失败，请稍后重试'
    res.status(error.status || 500).json({ message, code: error.clientCode })
  })
  if (frontend) app.use(frontend)
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, (error) => {
      if (error) return reject(error)
      logs.info('服务', 'SibTrack ' + (frontend ? 'Web 服务' : 'API 服务') + '已启动，端口 ' + server.address().port +
        (proxyHops ? '，客户端 IP 信任 ' + proxyHops + ' 层代理' : '，客户端 IP 使用直连地址'))
      let closing
      resolve({
        url: 'http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + server.address().port,
        close({ drain = false } = {}) {
          if (!server.listening) return closing
          // Finish long-lived responses first so they don't hold the server open.
          workspace.endStreams()
          if (!drain) {
            // Embedded callers rely on SQLite files being released before returning.
            server.close()
            server.closeAllConnections()
            return closing = Promise.resolve(workspace.close())
          }
          closing = new Promise((done) => {
            const timeout = setTimeout(() => server.closeAllConnections(), 5000)
            server.close(() => {
              clearTimeout(timeout)
              done()
            })
          }).then(workspace.close)
          return closing
        },
      })
    })
  }).catch(async (error) => {
    await workspace.close()
    throw error
  })
}
