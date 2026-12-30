import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { digest, magic, readWebPackage } from '../../api/hot-package.mjs'
import { openUpdates } from '../../api/hot-updates.mjs'
import { startService } from '../../api/service.mjs'
import { canInstall, desktopInstaller } from '../../desktop/main/installer.mjs'
import { buildHotPackage } from '../../tools/hot-release.mjs'
import { webFrontend } from '../../web/host.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'sib-hot-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dist = join(root, 'dist')
  const storage = join(root, 'updates')
  const { privateKey: key } = generateKeyPairSync('ed25519')
  mkdirSync(join(dist, 'assets'), { recursive: true })
  const page = '<head></head><div id="root"></div><script src="/assets/base.js"></script>'
  writeFileSync(join(dist, 'index.html'), page)
  writeFileSync(join(dist, 'capture.html'), '/* installed only */')
  writeFileSync(join(dist, 'config.js'), '/* private config */')
  writeFileSync(join(dist, 'assets/base.js'), '/* base */')
  buildHotPackage(root, '1.0.9', { dist, key })
  const base = JSON.parse(readFileSync(join(dist, 'version.json')))
  function pack(overrides) {
    const files = [['index.html', Buffer.from(page.replace('base.js', 'new.js')).toString('base64')],
      ['assets/new.js', Buffer.from('/* updated */').toString('base64')]]
    const payload = gzipSync(JSON.stringify({ ...base, files, version: '1.0.10', ...overrides }))
    return Buffer.concat([magic, sign(null, payload, key), payload])
  }
  return { dist, storage, base, pack, root, key }
}

test('signed releases reject bad assets, downgrades, incompatible hosts, stale confirmations and failed writes', t => {
  const { dist, storage, pack, base, root } = fixture(t)
  const host = openUpdates(dist, storage)
  const issued = readWebPackage(readFileSync(join(root, 'SibTrack-HotUpdate-1.0.9.sibhot')), base.publicKey)
  assert.deepEqual([...issued.files.keys()].sort(), ['/assets/base.js', '/index.html'])
  const corrupt = pack()
  corrupt[corrupt.length - 1] ^= 1
  assert.throws(() => host.inspect(corrupt), /签名/)
  assert.throws(() => host.inspect(Buffer.alloc(0)), /支持/)
  for (const name of ['../file.js', 'config.js', 'assets/../base.js', 'assets/host.exe', 'assets/missing.js']) {
    assert.throws(() => host.inspect(pack({ files: [['index.html', 'YQ=='], [name, 'Yg==']] })), /损坏/)
  }
  for (const props of [{ desktop: 'a'.repeat(64) }, { server: 'b'.repeat(64) }, { version: '1.0.9' }, { version: '0.9.9' }]) {
    const review = host.inspect(pack(props), 'member')
    assert.equal(review.reasons.length, 1)
    assert.equal(review.token, undefined)
  }
  const form = { current: base.version, token: host.inspect(pack(), 'member').token }
  assert.throws(() => host.change(form, 'other'), /失效/)
  const review = host.inspect(pack(), 'member')
  assert.throws(() => host.change(form, 'member'), /失效/)
  writeFileSync(storage, 'not a directory')
  assert.throws(() => host.change({ ...form, token: review.token }, 'member'), /写入/)
  assert.equal(host.status().version, base.version)
})

test('local desktop installs only the reviewed release after shutdown, backup and a final digest check', async t => {
  // Keep backup logs out of the Node 22 test runner's binary stdout stream.
  t.mock.method(console, 'log', message => t.diagnostic(message))
  const { root, dist, storage, pack } = fixture(t)
  const filename = join(root, 'workspace')
  const exe = join(dist, 'SibTrack.exe')
  assert.equal(canInstall(exe, [filename]), false)
  writeFileSync(join(dist, 'Uninstall SibTrack.exe'), 'fixture')
  assert.equal(canInstall(exe, [filename]), true)
  assert.equal(canInstall(exe, [filename, join(dist, 'data')]), false)
  assert.equal(canInstall(exe, [':memory:']), false)
  writeFileSync(join(root, 'full-updates'), 'unusable cache')
  assert.equal(desktopInstaller(root, filename), undefined)
  rmSync(join(root, 'full-updates'))
  const host = openUpdates(dist, storage, 'desktop')
  const bytes = Buffer.from('verified test installer')
  const desktop = { size: bytes.length, sha256: digest(bytes) }
  const release = { desktop: 'e'.repeat(64), installers: { desktop } }
  const review = data => host.inspect(pack(data), 'owner').fullToken
  assert.equal(review(release), undefined)
  let job
  host.bindInstaller(desktopInstaller(root, filename, value => { job = value }))
  assert.equal(review({ ...release, version: '1.0.9' }), undefined)
  assert.equal(review({ ...release, installers: { server: desktop } }), undefined)
  const token = review(release)
  assert.ok(token)
  const install = (body = bytes, session = 'owner', check = () => {}) => {
    const stream = Readable.from([body])
    stream.headers = { 'content-length': String(body.length) }
    return host.install(stream, token, session, check)
  }
  await assert.rejects(install(bytes, 'other'), /失效/)
  await assert.rejects(install(bytes.subarray(1)), /大小不符/)
  await assert.rejects(install(Buffer.alloc(bytes.length)), /校验失败/)
  await assert.rejects(install(bytes, 'owner', () => { throw Object.assign(Error('revoked'), { status: 401 }) }), { status: 401 })
  assert.equal(job, undefined)
  const first = await install()
  assert.throws(() => review(release), { status: 409 })
  assert.equal(job, undefined)
  first.start()
  job.cancel()
  assert.equal(host.status().installation.state, 'cancelled')
  await assert.rejects(install(), /失效/)
  const stage = async () => {
    const stream = Readable.from([bytes])
    stream.headers = { 'content-length': String(bytes.length) }
    const result = await host.install(stream, review(release), 'owner', () => {})
    result.start()
    return result.id
  }
  await stage()
  await assert.rejects(job.prepare()) // Missing database must stop the handoff.
  job.cancel()
  const service = await startService({ filename, port: 0 })
  await service.close({ drain: true })
  const changed = await stage()
  writeFileSync(join(root, 'full-updates', changed + '.part'), 'changed')
  await assert.rejects(job.prepare(), /已变化/)
  job.cancel()
  const id = await stage()
  const options = await job.prepare()
  assert.deepEqual(options.args, ['/S', '--updated', '--force-run'])
  assert.equal(options.execPath, join(root, 'full-updates', id + '.exe'))
  assert.deepEqual(readFileSync(options.execPath), bytes)
  assert.ok(readFileSync(join(filename + '.team.backups', id, 'team.sqlite')).length)
})

test('a signed API revision switches with its web assets, persists, and restores without losing the session', async t => {
  let service
  t.after(() => service?.close())
  const { root, dist, storage, base, pack, key } = fixture(t)
  const issued = readWebPackage(readFileSync(join(root, 'SibTrack-HotUpdate-1.0.9.sibhot')), base.publicKey)
  assert.equal(digest(issued.routes), base.api)
  // Build a second release from a copy with a real source edit, not a forged matching manifest.
  const results = join(import.meta.dirname, '../.results')
  mkdirSync(results, { recursive: true })
  const src = mkdtempSync(join(results, 'api-source-'))
  t.after(() => rmSync(src, { recursive: true, force: true, maxRetries: 3 }))
  for (const path of ['api', 'shared', 'desktop', 'deploy/server', 'web/host.mjs', 'web/packaged.mjs',
    'web/capture.html', 'web/client/features/capture', 'tools/hot-release.mjs'])
    cpSync(join(import.meta.dirname, '../..', path), join(src, path), { recursive: true })
  const { buildHotPackage: build } = await import(pathToFileURL(join(src, 'tools/hot-release.mjs')).href)
  const candidate = join(root, 'candidate')
  cpSync(dist, candidate, { recursive: true })
  const entry = join(src, 'api/http/workspace-routes.mjs')
  const source = readFileSync(entry, 'utf8').replace('  mountAdminMail(router', `
    router.get('/api/revision', (req, res) => res.json({
      actor: req.sibActor.id, preview: mailContent('**Updated**', 'markdown').text,
    }))
    mountAdminMail(router`)
  writeFileSync(entry, `import { mailContent } from '../../shared/mail-content.mjs'\n` + source)
  writeFileSync(join(candidate, 'index.html'), '<script src="/assets/new.js"></script>')
  writeFileSync(join(candidate, 'assets/new.js'), '/* updated */')
  const next = readFileSync(join(root, build(root, '1.0.10', { dist: candidate, key })))
  const { routes, api, server } = readWebPackage(next, base.publicKey)
  assert.equal(server, base.server)
  assert.notEqual(api, base.api)
  appendFileSync(join(src, 'api/http/accounts.mjs'), '\n// auth changed\n')
  const cold = readFileSync(join(root, build(root, '1.0.11', { dist: candidate, key })))
  assert.notEqual(readWebPackage(cold, base.publicKey).server, base.server)
  const start = () => startService({
    filename: join(root, 'db'), port: 0, frontend: webFrontend(undefined, { dist, storage }),
  })
  service = await start()
  const auth = {}
  const call = (path, data, headers = auth) => fetch(service.url + '/team/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { ...headers, 'content-type': Buffer.isBuffer(data) ? 'application/octet-stream' : 'application/json' },
    body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
  })
  const registration = await call('auth/register', {
    name: 'Founder', login: 'owner', password: 'Test-only-passphrase', project: 'Demo',
  })
  const { member } = await registration.json()
  auth.cookie = registration.headers.get('set-cookie').split(';')[0]
  auth['x-sib-actor'] = String(member)
  const inspect = data => call('admin/updates/inspect', Buffer.isBuffer(data) ? data : pack(data))
  const apply = form => call('admin/updates/apply', form)
  const page = async () => (await fetch(service.url + '/team')).text()
  const endpoint = () => call('revision')
  assert.equal((await inspect({ routes })).status, 422)
  assert.equal((await (await inspect({ api })).json()).token, undefined)
  assert.equal((await (await inspect(cold)).json()).token, undefined)
  const review = await (await inspect(next)).json()
  assert.equal(review.apiChanged, true)
  assert.equal(review.deployment, 'server')
  assert.ok(review.token && !review.routes)
  assert.equal((await endpoint()).status, 404)
  assert.match(await page(), /base\.js/)
  const result = await apply({ current: base.version, token: review.token })
  assert.equal(result.status, 200, await result.text())
  const expected = { actor: member, preview: 'Updated' }
  assert.deepEqual(await (await endpoint()).json(), expected)
  assert.equal((await call('revision', undefined, {})).status, 401)
  assert.match(await page(), /new\.js/)
  await service.close()
  service = await start()
  assert.deepEqual(await (await endpoint()).json(), expected)
  assert.equal((await call('workspace')).status, 200)
  assert.equal((await call('changes', { kind: 'create', project: 1, fields: { title: 'After update' } })).status, 200)
  const invalid = { version: '1.0.11', routes: 'module.exports = {}', api: digest('module.exports = {}') }
  const broken = await (await inspect(invalid)).json()
  assert.equal((await apply({ current: review.target, token: broken.token })).status, 422)
  assert.equal((await endpoint()).status, 200)
  assert.deepEqual(readFileSync(join(storage, 'active.sibhot')), next)
  assert.equal((await apply({ current: review.target, restore: true })).status, 200)
  assert.equal((await endpoint()).status, 404)
  assert.match(await page(), /base\.js/)
  assert.equal((await (await call('workspace')).json()).issues[0].title, 'After update')
  await service.close()
  writeFileSync(join(storage, 'active.sibhot'), pack(invalid))
  service = await start()
  const status = await (await call('admin/updates')).json()
  assert.equal(status.version, base.version)
  assert.match(status.warning, /接口无法加载/)
})

test('only the founder can switch verified pages; config, loaded chunks and recovery survive switching', async t => {
  const { dist, storage, base, pack } = fixture(t)
  const service = await startService({
    filename: ':memory:', port: 0, frontend: webFrontend(undefined, { dist, storage }),
  })
  const path = service.url + '/team/api/'
  const request = async (url, data, auth = {}, expected = 200) => {
    const raw = Buffer.isBuffer(data)
    const response = await fetch(path + url, {
      method: data ? 'POST' : 'GET',
      headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json', ...auth },
      body: raw ? data : data ? JSON.stringify(data) : undefined,
    })
    const result = await response.json()
    assert.equal(response.status, expected, JSON.stringify(result))
    if (result.member) return { cookie: response.headers.get('set-cookie').split(';')[0], 'x-sib-actor': String(result.member) }
    return result
  }
  const password = 'Test-only-passphrase'
  const page = async url => (await fetch(service.url + url)).text()
  const checkSigned = () => promisify(execFile)(process.execPath,
    [join(import.meta.dirname, '../../deploy/scripts/check.mjs'), service.url, '--signed', '--initialized'])
  try {
    const owner = await request('auth/register', { name: 'Owner', login: 'owner', password, project: 'Demo' })
    await checkSigned()
    const { code } = await request('admin/invites', { role: '观察员', project: 1 }, owner)
    const member = await request('auth/register', { name: 'User', login: 'user', password, code })
    const endpoint = 'admin/updates'
    await request(endpoint, null, {}, 401)
    await request(endpoint + '/inspect', pack(), member, 403)
    await request(endpoint + '/install', Buffer.from('not an installer'), member, 403)
    await request(endpoint + '/install', Buffer.from('not an installer'), { cookie: owner.cookie }, 409)
    await request(endpoint + '/apply', { restore: true }, member, 403)
    await request(endpoint + '/inspect', pack(), { cookie: owner.cookie }, 409)
    const review = await request(endpoint + '/inspect', pack(), owner)
    assert.deepEqual(review.reasons, [])
    assert.match(await page('/team'), /base\.js/)
    const form = { current: base.version, token: review.token }
    const applied = await request(endpoint + '/apply', form, owner)
    assert.equal(applied.version, '1.0.10')
    await checkSigned()
    await request(endpoint + '/apply', form, owner, 409)
    assert.equal(JSON.parse(await page('/version.json')).version, '1.0.10')
    assert.match(await page('/team'), /new\.js/)
    assert.match(await page('/'), /使用内置版本/)
    assert.match(await page('/team?recovery=1'), /base\.js/)
    assert.equal(await page('/config.js'), '/* private config */')
    assert.equal(await page('/assets/base.js'), '/* base */')
    const script = await fetch(service.url + '/assets/new.js')
    assert.match(script.headers.get('content-type'), /javascript/)
    assert.equal(await script.text(), '/* updated */')
    assert.equal(openUpdates(dist, storage).status().version, applied.version)
    writeFileSync(join(storage, 'active.sibhot'), 'truncated')
    const fallback = openUpdates(dist, storage).status()
    assert.equal(fallback.version, base.version)
    assert.match(fallback.warning, /已恢复/)
    const restored = await request(endpoint + '/apply', { current: applied.version, restore: true }, owner)
    assert.equal(restored.version, base.version)
    assert.match(await page('/team'), /base\.js/)
    assert.equal(await page('/assets/new.js'), '/* updated */')
    assert.equal(openUpdates(dist, storage).status().warning, undefined)
  } finally {
    await service.close()
  }
})
