import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { check } from '../workspace/workspace-rules.mjs'

export const platforms = ['linux-amd64', 'linux-arm64', 'windows-amd64']

function image(target) {
  check(platforms.includes(target), '不支持此系统架构', 400)
  try {
    // The release build injects the compressed images into server.cjs.
    if (typeof sibTurnImage !== 'undefined') return sibTurnImage(target)
    const base = process.resourcesPath && !process.defaultApp ?
      join(process.resourcesPath, 'turn') : resolve(import.meta.dirname, '../../../release/turn')
    return readFileSync(join(base, target))
  } catch {
    check(false, '未找到 TURN Agent，请先运行 npm run build:turn 或更新服务端', 503)
  }
}

const errors = {
  INVALID_KEY: '无法读取 SSH 私钥，请使用未加密的专用部署密钥',
  SSH_UNREACHABLE: '无法连接 SSH，请检查服务器地址和端口',
  HOST_KEY: '服务器主机密钥与指定的 SHA256 指纹不符，已取消部署',
  SSH_AUTH: 'SSH 身份验证失败，请检查账号与凭据',
  INSTALL: '安装失败，请检查 Linux 架构、systemd 和免交互 sudo 权限',
}

export function turnRunner(directory = tmpdir()) {
  const processes = new Set()
  let dir, file, closed = false
  function start(mode) {
    check(!closed, '服务正在关闭', 503)
    if (!file) {
      const windows = process.platform === 'win32'
      const target = (windows ? 'windows' : process.platform) + '-' + (process.arch === 'x64' ? 'amd64' : process.arch)
      const bytes = image(target)
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      dir = mkdtempSync(join(directory, '.sib-turn-'))
      const dest = join(dir, windows ? 'turn.exe' : 'turn')
      writeFileSync(dest, bytes, { mode: 0o700, flag: 'wx' })
      file = dest
    }
    const child = spawn(file, [mode], { windowsHide: true, stdio: 'pipe', env: {
      SYSTEMROOT: process.env.SYSTEMROOT, PATH: process.env.PATH,
    } })
    processes.add(child)
    child.on('error', () => {})
    child.stdin.on('error', () => {})
    child.once('close', () => processes.delete(child))
    return child
  }

  async function run(mode, job, target) {
    const data = target && image(target)
    const child = start(mode)
    const output = []
    let error = ''
    child.stdout.on('data', chunk => output.push(chunk))
    child.stderr.on('data', chunk => { error = (error + chunk).slice(-500) })
    const timer = setTimeout(() => child.kill(), mode === 'deploy' ? 90000 : 7000)
    child.stdin.write(JSON.stringify(job) + '\n')
    child.stdin.end(data || undefined)
    try {
      const [code] = await once(child, 'close').catch(() => [-1])
      const reason = Object.keys(errors).find(key => error.includes(key))
      check(code === 0, reason ? errors[reason] : mode === 'probe' ?
        '中继分配检测失败，请检查 Agent、UDP 端口、公网映射和服务器时间' : '无法完成 TURN 部署操作', 502)
      return Buffer.concat(output)
    } finally { clearTimeout(timer) }
  }

  return {
    run,
    async managed(config) {
      const child = start('managed')
      child.stderr.resume()
      child.stdin.write(JSON.stringify(config) + '\n')
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => child.kill(), 5000)
        child.once('close', () => {
          clearTimeout(timer)
          reject(Object.assign(Error('本机 TURN 启动失败，请检查端口占用和运行权限'), { status: 503 }))
        })
        child.stdout.once('data', data => {
          if (data.toString().trim() !== 'READY') return child.kill()
          clearTimeout(timer)
          resolve()
        })
      })
      return child
    },
    async close() {
      closed = true
      await Promise.all([...processes].map(child => {
        const done = once(child, 'close').catch(() => {})
        child.kill()
        return done
      }))
      if (file) unlinkSync(file)
      if (dir) rmdirSync(dir)
    },
  }
}
