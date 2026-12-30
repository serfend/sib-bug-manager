import assert from 'node:assert/strict'
import { execSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, existsSync, mkdtempSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

const root = join(import.meta.dirname, '../../..')
const scripts = join(root, 'src', 'deploy', 'scripts')
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(SIB_|VITE_|NODE_OPTIONS$|NODE_PATH$|NODE_USE_ENV_PROXY$|PATH$)/i.test(name)))
env.PATH = process.env.PATH

// Exercise the release script without writing into the workspace's release/ or .data/.
function build(dir) {
  for (const item of ['package.json', 'src/api', 'src/shared', 'src/tools/build-turn.mjs', 'src/turn']) {
    cpSync(join(root, item), join(dir, item), { recursive: true })
  }
  // TypeScript needs the installed dependencies, but the deployed bundle must run without them.
  const modules = join(dir, 'node_modules')
  symlinkSync(join(root, 'node_modules'), modules, 'junction')
  try {
    execSync('npm run build:backend', { cwd: dir, env, stdio: 'pipe', timeout: 180000 })
  } finally {
    unlinkSync(modules)
  }
  return join(dir, 'release', 'backend', 'server.cjs')
}

test('standalone team deployment: readiness, live WAL backup, shutdown, restart and restore', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sibtrack-ops-'))
  const children = new Set()
  t.after(async () => {
    for (const child of children) {
      const stopped = once(child, 'close')
      child.kill('SIGKILL')
      await stopped
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const bundle = build(dir)
  const key = randomBytes(32).toString('hex')
  const setup = join(dir, 'key')
  writeFileSync(setup, key + '\n', { mode: 0o600 })
  const base = join(dir, 'production.sqlite')
  const restored = join(dir, 'recovery.sqlite')
  const snapshot = join(dir, 'backup.sqlite')
  const options = (db) => ({
    cwd: dir, windowsHide: true,
    env: { ...env, HOST: '127.0.0.1', PORT: '0', SIB_DB: db, SIB_SETUP_FILE: setup },
  })
  function run(db, script, args, success = true) {
    const result = spawnSync(process.execPath, [join(scripts, script), ...args], {
      ...options(db), timeout: 10000, encoding: 'utf8',
    })
    assert.equal(result.status, success ? 0 : 1, result.error?.message || result.stderr)
  }
  async function start(db) {
    const args = ['--import', pathToFileURL(join(scripts, 'setup.mjs')).href]
    // Windows kill('SIGTERM') forcibly terminates Node. Deliver the same event inside this test child.
    if (process.platform === 'win32') args.push('-e',
      "process.stdin.once('data', () => process.emit('SIGTERM')); require(process.argv[1])")
    const child = spawn(process.execPath, [...args, bundle], options(db))
    children.add(child)
    const exited = once(child, 'close').then(([code, signal]) => {
      children.delete(child)
      return { code, signal }
    })
    let errors = ''
    child.stderr.on('data', (data) => { errors += data })
    const output = createInterface({ input: child.stdout })
    const [line] = await Promise.race([
      once(output, 'line', { signal: AbortSignal.timeout(10000) }),
      exited.then(() => []),
    ])
    const url = line?.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert.ok(url, 'Backend did not start: ' + errors)
    let cookie = ''
    async function request(path, body, expected = 200) {
      const file = Buffer.isBuffer(body)
      const response = await fetch(url + '/team/api/' + path, {
        headers: {
          cookie, origin: url,
          'content-type': file ? 'application/octet-stream' : 'application/json',
          'X-Sib-Filename': 'ops.log',
        },
        method: body ? 'POST' : 'GET',
        body: file ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(path === 'events' ? 45000 : 10000),
      })
      assert.equal(response.status, expected, path + ': ' + response.status)
      if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
      return response
    }
    async function stop() {
      if (process.platform === 'win32') child.stdin.end('stop')
      else child.kill('SIGTERM')
      const exit = await Promise.race([
        exited,
        once(AbortSignal.timeout(10000), 'abort').then(() => 'timeout'),
      ])
      assert.deepEqual(exit, { code: 0, signal: null }, errors)
      await assert.rejects(fetch(url + '/api/health', { signal: AbortSignal.timeout(2000) }),
        (error) => error.cause?.code === 'ECONNREFUSED')
    }
    run(db, 'check.mjs', [url])
    return { url, request, stop, get cookie() { return cookie } }
  }

  const server = await start(base)
  run(base, 'check.mjs', [server.url, '--initialized'], false)
  const credentials = { login: 'ops-test', password: randomBytes(24).toString('hex') }
  const owner = { ...credentials, name: 'Ops', project: 'Smoke' }
  await server.request('auth/register', owner, 403)
  await server.request('auth/register', { ...owner, key })
  run(base, 'check.mjs', [server.url, '--initialized'])
  const events = await server.request('events')
  assert.match(events.headers.get('content-type'), /text\/event-stream/)
  const stream = events.body.pipeThrough(new TextDecoderStream()).getReader()
  assert.match((await stream.read()).value, /data: sync/)
  const issue = { kind: 'create', project: 1, fields: { title: 'Deployment check' } }
  const { result: id } = await (await server.request('changes', issue)).json()
  assert.match((await stream.read()).value, /data: sync/)
  const files = 'issues/' + id + '/attachments'
  const bytes = Buffer.alloc(1024 * 1024 + 1, 'A')
  const file = await (await server.request(files, bytes, 201)).json()
  assert.ok(statSync(base + '.team-wal').size > 0)
  run(base, 'database.mjs', ['backup', snapshot])
  run(base, 'database.mjs', ['verify', snapshot])
  run(base, 'database.mjs', ['backup', snapshot], false)
  run(base, 'database.mjs', ['restore', snapshot], false)
  const stale = join(dir, 'stale.sqlite')
  writeFileSync(stale + '.team-wal', 'stale')
  run(stale, 'database.mjs', ['restore', snapshot], false)
  assert.equal(existsSync(stale + '.team'), false)
  await server.request('changes', { ...issue, fields: { title: 'After snapshot' } })

  // Acknowledge the headers before stopping; send the body only once SSE has ended.
  const pending = httpRequest(server.url + '/team/api/' + files, {
    method: 'POST',
    headers: {
      cookie: server.cookie, Expect: '100-continue', 'Content-Length': 4,
      'Content-Type': 'application/octet-stream', 'X-Sib-Filename': 'last.log',
    },
    signal: AbortSignal.timeout(10000),
  })
  await once(pending, 'continue')
  await Promise.all([
    server.stop(),
    once(pending, 'response').then(([response]) => {
      response.resume()
      assert.equal(response.statusCode, 201)
    }),
    (async () => {
      while (!(await stream.read()).done) { /* Drain any final notifications. */ }
      pending.end('last')
    })(),
  ])
  assert.equal(existsSync(base), false, 'Demo database was created')

  run(restored, 'database.mjs', ['restore', snapshot])
  for (const [db, count] of [[base, 2], [restored, 1]]) {
    const restarted = await start(db)
    await restarted.request('auth/login', credentials)
    const data = await (await restarted.request('workspace')).json()
    assert.equal(data.issues.length, count)
    assert.equal(data.issues.find((row) => row.id === id).title, issue.fields.title)
    assert.equal((await (await restarted.request(files)).json()).attachments.length, count)
    const attachment = await restarted.request(files + '/' + file.id)
    assert.deepEqual(Buffer.from(await attachment.arrayBuffer()), bytes)
    await restarted.stop()
  }
})
