import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { magic, readWebPackage } from '../../api/hot-package.mjs'
import { openUpdates } from '../../api/hot-updates.mjs'
import { startService } from '../../api/service.mjs'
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
  return { dist, storage, base, pack, root }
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
