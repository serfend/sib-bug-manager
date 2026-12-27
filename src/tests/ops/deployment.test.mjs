import assert from 'node:assert/strict'
import test from 'node:test'
import { connectWorkspace } from '../../desktop/main/workspace.mjs'
import { startService } from '../../api/service.mjs'
import { httpOrigin } from '../../shared/http.mjs'

const web = 'https://web.example.test'
const options = { filename: ':memory:', port: 0 }

test('desktop refuses an older server with an anonymous workspace', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    service: 'SibTrack', protocol: 1, frontend: true, teamOnly: false,
  }))
  await assert.rejects(connectWorkspace('.'), /请先升级并重启/)
})

test('the standalone API serves no SPA or assets and rejects unconfigured origins', async (t) => {
  const api = await startService(options)
  t.after(() => api.close())
  const health = await fetch(api.url + '/api/health')
  assert.equal((await health.json()).frontend, false)
  for (const path of ['/', '/team', '/index.html', '/config.js', '/sib.svg']) {
    assert.equal((await fetch(api.url + path)).status, 404)
  }
  const request = (origin) => fetch(api.url + '/team/api/auth/status', { headers: { origin } })
  assert.equal((await request(api.url)).status, 200)
  assert.equal((await request(api.url.replace('http:', 'https:'))).status, 200)
  assert.equal((await request(web)).status, 403)
})

test('credentialed CORS covers both namespaces, preflight, and authentication errors', async (t) => {
  const api = await startService({ ...options, allowedOrigins: 'http://localhost:5173, ' + web + '/' })
  t.after(() => api.close())
  for (const prefix of ['/api', '/team/api']) {
    const path = api.url + prefix + '/issues/1/attachments'
    const preflight = await fetch(path, {
      method: 'OPTIONS',
      headers: {
        Origin: web,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-sib-actor,x-sib-filename,x-sib-attachment-kind',
      },
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), web)
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true')
    assert.match(preflight.headers.get('vary'), /Origin/i)
    assert.match(preflight.headers.get('access-control-allow-methods'), /DELETE/)
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Sib-Filename/i)
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Sib-Attachment-Kind/i)
    for (const origin of ['null', web + '.invalid', 'http://web.example.test', web + ':3000']) {
      const denied = await fetch(path, { method: 'POST', headers: { origin } })
      assert.equal(denied.status, 403)
      assert.equal(denied.headers.has('access-control-allow-origin'), false)
    }
  }
  const origin = 'http://localhost:5173'
  const denied = await fetch(api.url + '/team/api/workspace', { headers: { origin } })
  assert.equal(denied.status, 401)
  assert.equal(denied.headers.get('access-control-allow-origin'), origin)
})

test('API and CORS configuration accept only HTTP(S) origins', () => {
  assert.equal(httpOrigin('https://Example.test:443/'), 'https://example.test')
  for (const bad of ['*', 'file:///app', 'https://*.test', web + '/api', web + '?x', 'https://a:b@host']) {
    assert.throws(() => httpOrigin(bad))
  }
})
