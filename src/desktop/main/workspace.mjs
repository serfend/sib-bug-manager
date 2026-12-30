import { join } from 'node:path'
import { startService } from '../../api/service.mjs'
import { startFrontend, webFrontend } from '../../web/host.mjs'
import { canInstall, desktopInstaller } from './installer.mjs'

export async function connectWorkspace(localDir, channel, quitForUpdate) {
  const port = Number(process.env.PORT || 18423)
  const remote = channel ? channel.serverUrl : process.env.SIB_SERVER_URL
  if (channel && !remote) throw Error('缺少客户端服务地址')
  const startLocal = () => {
    const filename = process.env.SIB_DB || join(localDir, 'sib.sqlite')
    const frontend = webFrontend(undefined, { storage: join(localDir, 'hot-updates'), deployment: 'desktop' })
    const paths = [localDir, filename, process.env.SIB_ATTACHMENT_ROOT].filter(Boolean)
    if (quitForUpdate && canInstall(process.execPath, paths))
      frontend.updates?.bindInstaller(desktopInstaller(localDir, filename, quitForUpdate))
    return startService({ filename, port, frontend })
  }
  // An ephemeral port requests a private service, never an existing workspace.
  if (!remote && port === 0) return startLocal()
  const url = new URL(remote || 'http://127.0.0.1:' + port)
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (
    !(url.protocol === 'https:' || (!channel && local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw Error('SIB_SERVER_URL 必须是 HTTPS 服务根地址或本机 HTTP 地址')
  }

  let response
  try {
    response = await fetch(new URL('/api/health', url), {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
  } catch (error) {
    // An explicitly configured team server must never fall back to a different local database.
    if (remote || error.cause?.code !== 'ECONNREFUSED') throw Error('连接工作空间失败：' + url.origin)
    return startLocal()
  }
  const health = await response.json().catch(() => null)
  if (!response.ok || health?.service !== 'SibTrack' || health.protocol !== 1) {
    throw Error(url.origin + ' 不是兼容的 SibTrack 服务，请检查地址或重启旧版服务。')
  }
  if (health.teamOnly !== true) {
    throw Error(url.origin + ' 仍在运行支持匿名访问的旧版服务，请先升级并重启该服务。')
  }
  if (health.frontend === false) {
    const defaultPort = channel?.profile === 'dev' ? 18428 : 18426
    return startFrontend({ port: Number(process.env.SIB_WEB_PORT || defaultPort), apiHost: url.origin })
  }
  return { url: url.origin }
}
