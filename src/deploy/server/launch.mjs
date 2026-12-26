import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseEnv } from 'node:util'
import { serve } from '../../api/serve.mjs'

const settings = new Set([
  'HOST', 'PORT', 'SIB_NO_BROWSER', 'SIB_DB', 'SIB_ATTACHMENT_ROOT', 'SIB_SETUP_KEY',
  'SIB_TEAM_POSTGRES_URL', 'SIB_CORS_ORIGINS', 'SIB_SECURE_COOKIE', 'SIB_CROSS_SITE_COOKIE',
])

function configure(root) {
  const file = join(root, 'server.env')
  if (existsSync(file)) {
    for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
      if (!settings.has(key)) throw Error('server.env 不支持配置项：' + key)
      process.env[key] ??= value
    }
  }
  const env = process.env
  if (!/^\d{1,5}$/.test(env.PORT ?? '18423') || Number(env.PORT) > 65535)
    throw Error('PORT 应为 1 至 65535 的端口号，或 0（自动分配）。')
  if (env.SIB_TEAM_POSTGRES_URL !== undefined) return
  // Reuse pre-launcher installations in place. New Windows installs survive ZIP directory changes.
  if (!env.SIB_DB && process.platform === 'win32') {
    const legacy = join(root, '.data/sib.sqlite')
    env.SIB_DB = existsSync(legacy + '.team') || !env.LOCALAPPDATA
      ? legacy : join(env.LOCALAPPDATA, 'SibTrack/Server/sib.sqlite')
  }
}

function checkWeb(dist) {
  try {
    const { version } = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
    const html = readFileSync(join(dist, 'index.html'), 'utf8')
    const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((match) => match[1])
    if (!version || !assets.some((name) => name.endsWith('.js'))) throw Error()
    for (const name of ['config.js', ...assets]) {
      const file = statSync(join(dist, name))
      if (!file.isFile() || !file.size) throw Error()
    }
    return version
  } catch {
    throw Error('dist 网页文件缺失或损坏，请重新完整解压服务端 ZIP。')
  }
}

function checkStorage(dist, path) {
  // Check the nearest existing parent too, in case it is a junction into the public directory.
  let parent = resolve(path)
  while (!existsSync(parent)) {
    if (parent === dirname(parent)) throw Error('无法访问数据目录：' + path)
    parent = dirname(parent)
  }
  const fromWeb = relative(realpathSync(dist), realpathSync(parent))
  if (!isAbsolute(fromWeb) && fromWeb !== '..' && !fromWeb.startsWith('..' + sep))
    throw Error('数据库和附件不能存放在公开的 dist 目录内，请检查 server.env。')
}

function localOrigin(host, port) {
  if (host === '::1' || host === '::') return 'http://[::1]:' + port
  if (host === 'localhost') return 'http://localhost:' + port
  if (host === '127.0.0.1' || host === '0.0.0.0') return 'http://127.0.0.1:' + port
}

async function alreadyRunning(host, port, version) {
  if (!port) return false
  // Check before opening or migrating a database on a second double-click.
  const probe = createServer((socket) => socket.destroy())
  try {
    await new Promise((resolve, reject) => {
      probe.once('error', reject)
      probe.listen(port, host, () => probe.close(resolve))
    })
    return false
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw Error('无法监听 ' + host + ':' + port + '，请检查 HOST、PORT 和权限。')
  }
  const origin = localOrigin(host, port)
  if (origin) {
    const options = { signal: AbortSignal.timeout(2000), redirect: 'error' }
    const get = async (path) => {
      const response = await fetch(origin + path, options)
      if (response.ok) return response.json()
    }
    const health = await get('/api/health').catch(() => null)
    if (health?.service === 'SibTrack' && health.protocol === 1 && health.teamOnly && health.frontend) {
      const current = await get('/version.json').catch(() => null)
      if (current?.version === version) return true
    }
  }
  throw Error(`端口 ${port} 已被占用。请先停止原服务，或在 server.env 中修改 PORT 后重试。`)
}

function showPage(origin) {
  if (!origin) return
  const url = origin + '/team'
  console.log('团队页面：' + url)
  const env = process.env
  if (process.platform !== 'win32' || env.SIB_NO_BROWSER === '1' ||
      env.SIB_SECURE_COOKIE === '1' || env.SIB_CROSS_SITE_COOKIE === '1') return
  const browser = spawn(join(env.SystemRoot, 'explorer.exe'), [url], {
    stdio: 'ignore', windowsHide: true,
    env: Object.fromEntries(Object.entries(env).filter(([key]) => !/^SIB_/i.test(key))),
  })
  browser.on('error', () => console.warn('无法自动打开浏览器，请手动访问上方地址。'))
  browser.unref()
}

export async function launchServer(frontend, dist) {
  configure(dirname(dist))
  const env = process.env
  const interactive = process.argv.includes('--start')
  const version = interactive && checkWeb(dist)
  const sqlite = env.SIB_TEAM_POSTGRES_URL === undefined
  if (sqlite && env.SIB_DB && env.SIB_DB !== ':memory:') checkStorage(dist, env.SIB_DB + '.team')
  if (env.SIB_ATTACHMENT_ROOT) checkStorage(dist, env.SIB_ATTACHMENT_ROOT)
  if (!interactive) return serve(frontend)

  const host = env.HOST || '127.0.0.1'
  const port = Number(env.PORT ?? 18423)
  console.log('SibTrack ' + version + '  |  Node.js ' + process.version)
  if (await alreadyRunning(host, port, version)) {
    console.log('检测到同版本服务正在运行，未启动新实例。')
    return showPage(localOrigin(host, port))
  }
  if (!sqlite) console.log('数据库：PostgreSQL')
  else if (env.SIB_DB === ':memory:') console.log('临时内存库：停止服务后数据不保留。')
  else console.log('团队数据库：' + resolve((env.SIB_DB || '.data/sib.sqlite') + '.team'))
  const url = await serve(frontend)
  if (!url) return
  console.log('服务已就绪。请保持窗口开启，按 Ctrl+C 停止服务。')
  showPage(localOrigin(host, new URL(url).port || '80'))
}
