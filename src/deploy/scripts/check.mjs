import assert from 'node:assert/strict'

async function check(origin, options) {
  const url = new URL(origin)
  assert.ok(['http:', 'https:'].includes(url.protocol) && url.href === url.origin + '/',
    'Expected an HTTP(S) origin without credentials, path or query')
  assert.ok(options.every((arg) => ['--web', '--signed', '--initialized'].includes(arg)),
    'Usage: node check.mjs [origin] [--web] [--signed] [--initialized]')
  const signed = options.includes('--signed')

  const signal = AbortSignal.timeout(5000)
  async function get(path, expected = 200) {
    const response = await fetch(new URL(path, url), {
      signal,
      redirect: 'error',
      headers: { Origin: url.origin },
    })
    assert.equal(response.status, expected, path + ': HTTP ' + response.status)
    return response
  }

  const health = await (await get('/api/health')).json()
  assert.equal(health.service, 'SibTrack')
  assert.equal(health.protocol, 1)
  assert.equal(health.frontend, signed, signed ? 'Expected the integrated server' : 'Expected the standalone backend')
  assert.equal(health.teamOnly, true, 'Expected an authenticated team service')

  // Unlike /api/health, auth/status reads the team database.
  const status = await (await get('/team/api/auth/status')).json()
  assert.equal(status.teamOnly, true)
  assert.equal(typeof status.initialized, 'boolean')
  assert.ok(status.initialized || status.setupKey === true, 'Unprotected initial registration')
  if (options.includes('--initialized')) assert.ok(status.initialized, 'Team not initialized')
  for (const path of ['/api/workspace', '/team/api/workspace']) {
    await (await get(path, 401)).body?.cancel()
  }
  if (signed || options.includes('--web')) {
    const page = await get('/team')
    assert.match(page.headers.get('content-type') || '', /^text\/html\b/)
    const html = await page.text()
    assert.match(html, /id="root"/, 'Missing team UI')
    if (signed) {
      const { version, baseVersion } = await (await get('/version.json')).json()
      assert.match(baseVersion, /^\d+\.\d+\.\d+$/, 'Missing signed release version')
      assert.match(version, /^\d+\.\d+\.\d+$/, 'Missing active version')
      assert.ok(html.includes('<meta name="sib-version" content="' + version + '">'), 'Not serving the active signed UI')
      await (await get('/team/api/admin/updates', 401)).body?.cancel()
    }
    const entry = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
    assert.ok(entry, 'Missing built frontend entry')
    for (const path of ['/config.js', entry]) {
      const script = await get(path)
      assert.match(script.headers.get('content-type') || '', /javascript/)
      await script.body?.cancel()
    }
  }
  console.log('SibTrack: ready, team only, ' + (status.initialized ? 'initialized' : 'setup key required'))
}

const options = process.argv.slice(2)
const origin = options[0] && !options[0].startsWith('--') ? options.shift() : 'http://127.0.0.1:18080'
try {
  await check(origin, options)
} catch (error) {
  console.error('SibTrack: not ready:', error.message, error.cause?.code || '')
  process.exitCode = 1
}
