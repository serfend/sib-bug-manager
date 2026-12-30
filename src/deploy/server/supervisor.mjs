import { fork } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { validVersion } from '../../api/hot-package.mjs'
import { serve } from '../../api/serve.mjs'
import { runningVersion } from './running.mjs'
import { snapshot } from './snapshot.mjs'
import { checkWeb, stageUpdate } from './stage.mjs'

const valid = job => /^[0-9a-f-]{36}$/.test(job?.id) && validVersion(job.target)
export const updateRoot = root => join(root, '.data/server-updates')

export function activeProgram(root) {
  const dir = updateRoot(root)
  const state = join(dir, 'active.json')
  if (existsSync(join(dir, 'pending.json')))
    throw Error('升级尚未完成，请勿重复启动。若升级意外中断，请先核对 pending.json、数据库和升级备份。')
  if (!existsSync(state)) return root
  const job = JSON.parse(readFileSync(state, 'utf8'))
  if (!valid(job)) throw Error('服务端版本记录无效。')
  // A freshly deployed image may already supersede the volume's last upgrade.
  if (job.target.localeCompare(checkWeb(join(root, 'dist')), 'en', { numeric: true }) <= 0) return root
  const program = join(dir, job.id)
  if (checkWeb(join(program, 'dist')) !== job.target) throw Error('升级目录与当前版本记录不符。')
  return program
}

// Only the child owns the HTTP listener and database. The original launcher
// remains alive, so even a broken replacement cannot disable rollback.
export async function runWorker(frontend) {
  if (!process.send || !frontend.updates) throw Error('需要从原启动目录运行 start.bat。')
  const installer = {
    async stage(stream, expected, recheck) {
      const job = await stageUpdate(updateRoot(process.cwd()), stream, expected, recheck)
      return { ...job, start: () => void finish(job) }
    },
  }
  frontend.updates.bindInstaller(installer)
  frontend.maintenance = true
  let close, closing = false
  async function finish(job) {
    if (closing) return
    closing = true
    try {
      await close({ drain: true })
      if (job && process.connected) await new Promise((resolve, reject) =>
        process.send({ type: 'install', job }, error => error ? reject(error) : resolve()))
      process.exit(0)
    } catch {
      process.exit(1)
    }
  }
  const url = await serve(frontend, stop => { close = stop })
  if (!url) return process.exit(1)
  process.on('message', message => {
    if (message.type === 'open') {
      installer.result = message.result
      frontend.maintenance = false
    }
    if (message.type === 'stop') void finish()
  })
  process.once('disconnect', () => void finish())
  if (!process.connected) return finish()
  process.send({ type: 'ready' })
}

async function boot(program, origin, version) {
  const child = fork(join(program, 'server.cjs'), ['--managed'], {
    cwd: process.cwd(), windowsHide: true,
    execPath: process.platform === 'win32' && program !== process.cwd() ? join(program, 'runtime/node.exe') : process.execPath,
    execArgv: ['--disable-warning=ExperimentalWarning'],
  })
  let request
  const exited = new Promise(resolve => {
    child.once('exit', code => resolve(code === 0 ? request : undefined))
    child.once('error', () => { if (!child.pid) resolve() })
  })
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('服务启动超时。')), 60000)
      timer.unref()
      child.once('error', reject)
      exited.then(() => { clearTimeout(timer); reject(Error('服务进程已退出。')) })
      child.on('message', message => {
        if (message.type === 'ready') {
          clearTimeout(timer)
          resolve()
        }
        if (message.type === 'install' && valid(message.job)) request = message.job
      })
    })
    if (await runningVersion(origin) !== version || !child.connected) throw Error('服务端版本或健康检查未通过。')
    return { child, exited }
  } catch (error) {
    child.kill('SIGKILL')
    await exited
    throw error
  }
}

export async function supervise(root, program, origin, version, ready) {
  const dir = updateRoot(root)
  const pending = join(dir, 'pending.json')
  const database = resolve((process.env.SIB_DB || '.data/sib.sqlite') + '.team')
  let worker, stopping = false
  const stop = () => {
    stopping = true
    if (worker?.child.connected) worker.child.send({ type: 'stop' })
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  worker = await boot(program, origin, version)
  worker.child.send({ type: 'open' })
  ready()
  while (!stopping) {
    const job = await worker.exited
    if (!job || stopping) break
    const next = join(dir, job.id)
    let restore, candidate, marked = false
    try {
      writeFileSync(pending, JSON.stringify(job), { flag: 'wx', mode: 0o600, flush: true })
      marked = true
      restore = await snapshot(database, process.env.SIB_ATTACHMENT_ROOT, job.id)
      candidate = await boot(next, origin, job.target)
      // One atomic pointer switch. No user requests have reached the candidate yet.
      renameSync(pending, join(dir, 'active.json'))
    } catch (error) {
      console.error('升级未完成：' + error.message)
      if (candidate) {
        candidate.child.kill('SIGKILL')
        await candidate.exited
      }
      if (restore) restore()
      if (marked) rmSync(pending)
      worker = await boot(program, origin, version)
      worker.child.send({ type: 'open', result: { ...job, state: restore ? 'rolledBack' : 'backupFailed' } })
      continue
    }
    program = next
    version = job.target
    worker = candidate
    worker.child.send({ type: 'open', result: { ...job, state: 'installed' } })
    console.log('已升级至 SibTrack ' + version)
  }
  if (worker.child.connected) worker.child.send({ type: 'stop' })
  await worker.exited
  if (!stopping && worker.child.exitCode) process.exitCode = 1
}
