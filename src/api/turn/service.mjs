import { createHmac, randomBytes } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { dirname } from 'node:path'
import { existsSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { check } from '../workspace/workspace-rules.mjs'
import { platforms, turnRunner } from './runner.mjs'

const key = () => randomBytes(32).toString('hex')
const lifetime = 3900
function localAddress(host) {
  if (host === 'localhost' || host === '::1') return '127.0.0.1'
  if (isIPv4(host) && host !== '0.0.0.0') return host
  return Object.values(networkInterfaces()).flat().find(item => item.family === 'IPv4' && !item.internal)?.address ?? '127.0.0.1'
}

function validate(address, port) {
  check(isIPv4(address) && !address.startsWith('0.') && Number(address.split('.')[0]) < 224 &&
    !address.startsWith('169.254.'), '请填写可访问的 IPv4 地址')
  check(Number.isInteger(port) && port >= 1024 && port <= 65535 && (port < 49160 || port > 49259),
    '服务端口应为 1024 至 65535，且不能占用中继端口段')
}

function publicNode(node) {
  if (!node) return null
  const { kind, address, port, platform, automatic } = node
  return { kind, address, port, platform, automatic }
}

function credentials(node, actor, id) {
  const endpoint = node.address + ':' + node.port
  // TURN REST credentials cover one hour of sharing, setup and clock skew.
  const tag = createHmac('sha256', node.secret).update(actor + ':' + id).digest('hex').slice(0, 24)
  const username = (Math.floor(Date.now() / 1000) + lifetime) + ':' + tag
  return {
    urls: ['turn:' + endpoint + '?transport=udp', 'turn:' + endpoint + '?transport=tcp'],
    username, credential: createHmac('sha1', node.secret).update(username).digest('base64'),
  }
}

export function createTurn({ filename, host, logs }) {
  const path = filename === ':memory:' ? undefined : process.env.SIB_TURN_FILE || filename + '.turn.json'
  const runner = turnRunner(path ? dirname(path) : undefined)
  const external = process.env.SIB_CHAT_ICE_SERVERS !== undefined
  const autoIP = localAddress(host)
  const local = (address, port = 3478) => ({
    kind: 'local', automatic: !address, address: address || autoIP,
    bind: !address && autoIP.startsWith('127.') ? '127.0.0.1' : '0.0.0.0', port, secret: key(),
  })
  let state = { revision: 0, active: local(), pending: null }
  if (!external && path && existsSync(path)) {
    try {
      state = JSON.parse(readFileSync(path, 'utf8'))
      check(Number.isSafeInteger(state.revision) && state.revision >= 0 && state.active, '无效的中继配置')
      for (const node of [state.active, state.pending].filter(Boolean)) {
        validate(node.address, node.port)
        check(['local', 'ssh', 'agent'].includes(node.kind) && /^[0-9a-f]{64}$/.test(node.secret) &&
          ['127.0.0.1', '0.0.0.0'].includes(node.bind), '无效的中继配置')
      }
      if (state.active.automatic) state.active = local(undefined, state.active.port)
    } catch {
      // Don't overwrite a damaged configuration or prevent the rest of the API from starting.
      const message = '中继配置文件不可用，请检查文件内容和读取权限后重启服务'
      logs?.info('服务', message)
      const unavailable = () => check(false, message, 503)
      return { status: unavailable, change: unavailable, servers: () => [], close: async () => {} }
    }
  }
  let server, starting, failed, switching, busy = false, closed = false
  const draining = new Map()
  function save(active, pending = null) {
    const next = { revision: state.revision + 1, active, pending }
    if (path) {
      const tmp = path + '.' + key() + '.tmp'
      try {
        writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
        renameSync(tmp, path)
      } catch {
        try { unlinkSync(tmp) } catch {}
        check(false, '无法保存中继配置，请检查配置目录权限', 500)
      }
    }
    state = next
  }
  async function stop(worker) {
    if (!worker) return
    const { child } = worker
    clearTimeout(worker.timer)
    draining.delete(worker.config.port)
    if (server === worker) server = undefined
    if (child.exitCode !== null || child.signalCode !== null) return
    await new Promise(resolve => {
      const timer = setTimeout(() => child.kill(), 2000)
      child.once('close', () => { clearTimeout(timer); resolve() })
      child.stdin.end()
    })
  }
  // Existing ICE allocations stay bound to their original socket until the last
  // issued credential expires. A quick switch back can reuse the same process.
  function drain(worker) {
    if (!worker) return
    if (server === worker) server = undefined
    const remaining = worker.until - Date.now()
    if (remaining <= 0) return stop(worker)
    draining.set(worker.config.port, worker)
    worker.timer = setTimeout(() => stop(worker), remaining).unref()
  }
  async function launch(config) {
    const child = await runner.managed(config)
    const worker = { child, config, until: 0 }
    child.once('close', () => {
      clearTimeout(worker.timer)
      if (server === worker) server = undefined
      if (draining.get(config.port) === worker) draining.delete(config.port)
    })
    return worker
  }
  async function ensureLocal() {
    if (switching) await switching.catch(() => {})
    if (closed || server || state.active.kind !== 'local' || external) return
    if (!starting) {
      starting = launch(state.active).then(worker => {
        server = worker
        failed = undefined
      }).catch(error => {
        failed = error.status ? error.message : '本机中继暂时不可用'
        logs?.info('服务', failed)
      }).finally(() => { starting = undefined })
    }
    await starting
  }
  async function selectLocal(target) {
    await starting
    const existing = server?.config.port === target.port ? server : draining.get(target.port)
    const reuse = existing && existing.config.address === target.address && existing.config.bind === target.bind
    check(!existing || reuse || existing.until <= Date.now(), '此端口仍有有效的协助凭据，请更换端口或稍后再试', 409)
    if (existing && !reuse) await stop(existing)
    const next = reuse ? existing : await launch(target)
    if (reuse) target.secret = next.config.secret
    try {
      save(target)
    } catch (error) {
      if (!reuse) await stop(next)
      throw error
    }
    clearTimeout(next.timer)
    draining.delete(target.port)
    const previous = server
    server = next
    failed = undefined
    if (previous !== next) await drain(previous)
  }
  async function status() {
    await ensureLocal()
    return {
      revision: state.revision, active: publicNode(state.active), pending: publicNode(state.pending), autoIP,
      external, running: !!server, error: state.active.kind === 'local' ? failed : undefined,
    }
  }
  async function provision(body, mode) {
    const { address, port, platform } = body
    validate(address, port)
    check(platforms.includes(platform), '请选择目标服务器架构')
    check(!address.startsWith('127.') || autoIP.startsWith('127.'), '目标服务器不能使用回环地址')
    const target = { kind: mode, address, port, platform, bind: address.startsWith('127.') ? '127.0.0.1' : '0.0.0.0', secret: key() }
    check(state.active.kind === 'local' || state.active.address !== address ||
      (mode === 'agent' && state.active.port !== port), '请先切回业务服务器，再重新部署当前中继', 409)
    if (mode === 'agent') {
      const data = await runner.run('package', { config: target }, platform)
      save(state.active, target)
      return data
    }
    const { login, sshPort, fingerprint, password, privateKey, sshHost } = body
    check(platform.startsWith('linux-') && /^[a-z_][a-z0-9_-]{0,31}$/i.test(login || ''), 'SSH 部署需要 Linux 和有效用户名')
    check(typeof sshHost === 'string' && /^[a-z0-9.-]{1,253}$/i.test(sshHost) &&
      Number.isInteger(sshPort) && sshPort > 0 && sshPort <= 65535, 'SSH 主机或端口无效')
    check(/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint || ''), '请填写目标主机的 SHA256 指纹')
    check((typeof privateKey === 'string' && privateKey.length > 0 && privateKey.length <= 32768 && !password) ||
      (typeof password === 'string' && password.length > 0 && password.length <= 1024 && !privateKey), '请提供 SSH 密码或私钥')
    await runner.run('deploy', { config: target, host: sshHost, sshPort, login, fingerprint, password, key: privateKey }, platform)
    save(state.active, target)
    await delay(700)
  }

  return {
    status,
    async servers(actor, id) {
      await ensureLocal()
      const node = state.active
      if (external) return []
      if (node.kind === 'local') {
        if (!server) return []
        server.until = Date.now() + lifetime * 1000
      }
      return [{ urls: 'stun:' + node.address + ':' + node.port }, credentials(node, actor, id)]
    },
    async change(action, body) {
      check(!external, '中继由 SIB_CHAT_ICE_SERVERS 管理', 409)
      check(!busy && body.revision === state.revision, '配置正在变更，请刷新后重试', 409)
      busy = true
      try {
        if (action === 'agent') return await provision(body, action)
        if (action === 'ssh') await provision(body, action)
        if (action === 'activate' || action === 'ssh') {
          check(state.pending, '没有待启用的目标服务器', 409)
          await runner.run('probe', state.pending)
          await starting
          save(state.pending)
          await drain(server)
        } else if (action === 'cancel') {
          save(state.active)
        } else if (action === 'local') {
          const target = local(body.address, body.port)
          validate(target.address, target.port)
          switching = selectLocal(target)
          try {
            await switching
          } catch (error) {
            switching = undefined
            await ensureLocal()
            throw error
          } finally { switching = undefined }
        } else if (action === 'test') {
          await ensureLocal()
          await runner.run('probe', state.active)
        } else check(false, '未知中继操作')
        return await status()
      } finally { busy = false }
    },
    async close() {
      closed = true
      await runner.close()
    },
  }
}
