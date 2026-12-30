import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { path7za } from '7zip-bin'
import { buildSync } from 'esbuild'
import { digest, magic } from '../../api/hot-package.mjs'

test('signed server ZIP: reject altered upload, preserve data on restart and roll back a failed migration', { timeout: 60000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'sibtrack upgrade '))
  const base = join(root, 'data/team')
  const db = base + '.team'
  const attachments = join(root, 'files')
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' })
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  probe.close()
  let child, output = ''
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      const closed = once(child, 'close')
      child.kill()
      await closed
      // On Windows the worker drains independently after the launcher exits.
      for (let i = 0; i < 120; i++) {
        if (!await call('auth/status').catch(() => null)) return
        await delay(50)
      }
      assert.fail(output)
    }
  }
  t.after(async () => {
    await stop()
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  })
  const bundle = buildSync({
    entryPoints: [join(import.meta.dirname, '../../web/packaged.mjs')], write: false,
    platform: 'node', target: 'node22', format: 'cjs', bundle: true, define: { 'import.meta.dirname': '__dirname' },
  }).outputFiles[0].contents
  const html = '<head></head><script src="/assets/main.js"></script>'
  const manifest = version => ({ format: 1, version, publicKey, desktop: digest('desktop'), server: digest(version) })
  if (process.platform !== 'win32' && isAbsolute(path7za)) chmodSync(path7za, 0o755)
  function release(dir, version, code) {
    mkdirSync(join(dir, 'dist/assets'), { recursive: true })
    mkdirSync(join(dir, 'runtime'))
    writeFileSync(join(dir, 'server.cjs'), code)
    const meta = manifest(version)
    writeFileSync(join(dir, 'dist/version.json'), JSON.stringify(meta))
    writeFileSync(join(dir, 'dist/index.html'), html)
    for (const name of ['start.bat', 'server.env.example', 'postgres.cjs', 'dist/config.js', 'dist/assets/main.js', 'runtime/LICENSE'])
      writeFileSync(join(dir, name), '// test')
    if (process.platform === 'win32') copyFileSync(process.execPath, join(dir, 'runtime/node.exe'))
    else writeFileSync(join(dir, 'runtime/node.exe'), 'unusable')
    if (dir === root) return
    const path = join(root, version + '.zip')
    execFileSync(path7za, ['a', '-tzip', '-mx1', path, '*'], { cwd: dir, windowsHide: true })
    const zip = readFileSync(path)
    const files = ['index.html', 'assets/main.js'].map(name => [name, readFileSync(join(dir, 'dist', name), 'base64')])
    const installers = { server: { managed: 1, size: zip.length, sha256: digest(zip) } }
    const payload = gzipSync(JSON.stringify({ ...meta, files, installers }))
    return { hot: Buffer.concat([magic, sign(null, payload, keys.privateKey), payload]), zip }
  }
  release(root, '1.0.0', bundle)
  writeFileSync(join(root, 'dist/config.js'), '// deployment-specific settings')
  const good = release(join(root, 'good'), '1.0.1', bundle)
  const bad = release(join(root, 'bad'), '1.0.2',
    'const db = new (require("node:sqlite").DatabaseSync)(process.env.SIB_DB + ".team"); db.exec("CREATE TABLE failed(id)"); process.exit(1)')
  const headers = {}
  const url = 'http://127.0.0.1:' + port + '/team/api/'
  function call(path, data, extra) {
    return fetch(url + path, {
      method: data ? 'POST' : 'GET',
      headers: { ...headers, 'content-type': Buffer.isBuffer(data) ? 'application/octet-stream' : 'application/json', ...extra },
      body: Buffer.isBuffer(data) ? data : JSON.stringify(data), signal: AbortSignal.timeout(15000),
    })
  }
  async function waitFor(path, predicate) {
    for (let i = 0; i < 100; i++) {
      const res = await call(path).catch(() => {})
      if (res?.ok && predicate(await res.json())) return
      if (child.exitCode !== null) break
      await delay(100)
    }
    assert.fail(output)
  }
  async function start() {
    child = spawn(process.execPath, ['server.cjs', '--start'], { cwd: root, windowsHide: true,
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^SIB_/i.test(key))),
        PORT: String(port), HOST: '127.0.0.1', SIB_DB: base, SIB_NO_BROWSER: '1', SIB_ATTACHMENT_ROOT: attachments } })
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    await waitFor('auth/status', () => true)
  }
  await start()
  const auth = await call('auth/register', { login: 'owner', password: 'SibTrack-Testing', name: 'Owner', project: 'Demo' })
  headers.cookie = auth.headers.get('set-cookie').split(';')[0]
  headers['x-sib-actor'] = String((await auth.json()).member)
  const create = await call('changes', { kind: 'create', project: 1, fields: { title: 'Keep this' } })
  assert.ok(create.ok, await create.text())
  const issue = (await (await call('workspace')).json()).issues[0].id
  const path = 'issues/' + issue + '/attachments'
  const uploaded = await call(path, Buffer.from('test file'), { 'x-sib-filename': 'sample.txt' })
  assert.equal(uploaded.status, 201, await uploaded.clone().text())
  const file = path + '/' + (await uploaded.json()).id
  const updates = 'admin/updates'
  const external = join(attachments, readdirSync(attachments, { recursive: true }).find(name => name.endsWith('.bin')))
  for (const [pkg, state] of [[good, 'backupFailed'], [good, 'installed'], [bad, 'rolledBack']]) {
    const { fullToken } = await (await call(updates + '/inspect', pkg.hot)).json()
    assert.ok(fullToken, output)
    const install = bytes => call(updates + '/install', bytes, { 'x-sib-update': fullToken })
    if (state === 'backupFailed') {
      assert.equal((await call(updates + '/install', Buffer.from('test'), { 'x-sib-update': 'unknown' })).status, 409)
      pkg.zip[0] ^= 1
      assert.equal((await install(pkg.zip)).status, 422)
      pkg.zip[0] ^= 1
      assert.equal((await (await call(updates)).json()).base, '1.0.0')
      writeFileSync(external, 'bad bytes')
    }
    const response = await install(pkg.zip)
    const result = await response.json()
    assert.equal(response.status, 202, JSON.stringify(result) + output)
    const version = state === 'backupFailed' ? '1.0.0' : '1.0.1'
    await waitFor(updates, status => status.base === version && status.installation?.state === state)
    assert.equal(await (await fetch(new URL('/config.js', url))).text(), '// deployment-specific settings')
    if (state === 'backupFailed') {
      writeFileSync(external, 'test file')
      continue
    }
    assert.equal(await (await call(file)).text(), 'test file')
    const folder = join(db + '.backups', result.id)
    assert.ok(existsSync(join(folder, 'team.sqlite')))
    assert.ok(readdirSync(folder, { recursive: true }).some(name => name.endsWith('.bin')))
  }
  await stop()
  await start()
  const source = new DatabaseSync(db, { readOnly: true })
  assert.equal(source.prepare("SELECT name FROM sqlite_master WHERE name='failed'").get(), undefined)
  source.close()
  assert.equal((await (await call(updates)).json()).base, '1.0.1')
  assert.equal(await (await call(file)).text(), 'test file')
})
