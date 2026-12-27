import { startService } from '../api/service.mjs'
import { createFeishuNotifier } from '../api/notifications/feishu.mjs'
import { webFrontend } from './host.mjs'

let assets
if (process.argv.includes('--dev')) {
  const { createServer } = await import('vite')
  const hmr = process.env.SIB_HMR_PORT
    ? { host: '127.0.0.1', port: Number(process.env.SIB_HMR_PORT) }
    : undefined
  const vite = await createServer({ root: import.meta.dirname, server: { middlewareMode: true, hmr } })
  assets = vite.middlewares
}
const service = await startService({
  filename: process.env.SIB_DB || '.data/sib.sqlite',
  port: Number(process.env.PORT || 18423),
  frontend: webFrontend(assets),
  allowedOrigins: process.env.SIB_CORS_ORIGINS,
  issueNotifications: createFeishuNotifier(process.env.SIB_FEISHU_BOTS),
})
console.log('SibTrack: ' + service.url)
