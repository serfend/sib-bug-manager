import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { parseEnv } from 'node:util'
import { startService } from '../../api/service.mjs'
import { sqliteLoginSchema } from '../../api/workspace/login-activity.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const password = 'local-test-password-42'
const desktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'
const mobile = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'

async function activity(teamPostgresUrl) {
  const service = await startService({ filename: ':memory:', port: 0, teamPostgresUrl, proxyHops: 1 })
  try {
    await verify(service)
  } finally {
    await service.close()
  }
}

async function verify(service) {
  function client(agent = desktop, ip = '192.0.2.1') {
    let cookie = ''
    return async (path, body, status = 200) => {
      const res = await fetch(service.url + '/team/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, 'content-type': 'application/json', 'user-agent': agent, 'x-forwarded-for': ip },
        body: body && JSON.stringify(body),
      })
      assert.equal(res.status, status, path)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      const set = res.headers.get('set-cookie')
      if (set) cookie = set.split(';')[0]
      return res.json()
    }
  }
  const admin = client(), user = client(), phone = client(mobile, '2001:db8::1')
  const { member: owner } = await admin('auth/register', { name: '何浩', login: 'owner', project: '项目', password })
  const { code } = await admin('admin/invites', { project: 1, role: '开发工程师' })
  const credentials = { login: 'peer', password }
  const { member: actor } = await user('auth/register', { ...credentials, name: '王琦', code })
  const devices = 'auth/devices?actor=' + actor
  const history = 'auth/login-history?actor=' + actor
  const revoke = 'auth/devices/revoke'
  await client()(devices, undefined, 401)
  await phone('auth/login', { ...credentials, password: 'wrong' }, 401)
  await phone('auth/login', credentials)
  const list = await user(devices)
  assert.equal(list.total, 2)
  const [current, other] = list.rows
  assert.equal(current.current, true)
  assert.equal(current.device.browser, 'Chrome 130')
  assert.equal(current.device.system, 'Windows')
  assert.ok(current.started && current.seen >= current.started)
  assert.equal(other.current, false)
  assert.equal(other.device.kind, 'mobile')
  assert.equal(other.device.browser, 'Safari 18')
  assert.equal(other.ip, '2001:db8::1')
  assert.match(other.id, /^[a-f0-9]{32}$/)
  assert.doesNotMatch(JSON.stringify(list), /digest|cookie|Mozilla|password/)
  assert.equal((await phone(devices)).rows[0].id, other.id)
  await admin(devices, undefined, 409)
  await admin(history, undefined, 409)
  await admin(revoke, { actor: owner, scope: 'one', id: other.id }, 409)
  await admin(revoke, { actor, scope: 'all' }, 409)
  await user(revoke, { actor, scope: 'one' }, 400)
  await user(revoke, { actor, scope: 'all', id: other.id }, 400)
  assert.equal((await phone(devices)).total, 2)
  const log = await user(history)
  assert.deepEqual(log.rows.map(r => r.result), ['success', 'failed', 'success'])
  assert.deepEqual(log.rows.map(r => r.method), ['password', 'password', 'register'])
  assert.doesNotMatch(JSON.stringify(log), /digest|wrong|Mozilla|local-test|cookie/)
  assert.equal((await user(history + '&result=failed')).rows[0].ip, other.ip)
  assert.equal((await user(history + '&since=1&until=2')).total, 0)
  for (const filter of ['&result=no', '&page=0', '&days=100', '&since=2&until=1', '&until=5'])
    await user(history + filter, undefined, 400)
  assert.deepEqual(await user(revoke, { actor, scope: 'one', id: other.id }), { count: 1, signedOut: false })
  await phone(devices, undefined, 401)
  await user(revoke, { actor, scope: 'one', id: other.id }, 409)
  for (let i = 0; i < 8; i++) await phone('auth/login', credentials)
  const first = await user(history)
  assert.equal(first.rows.length, first.pageSize)
  const third = client('private-agent/1.2.3')
  await third('auth/login', credentials)
  const second = await user(history + '&anchor=' + first.anchor + '&page=2')
  assert.equal(second.total, 11)
  assert.deepEqual(second.rows, log.rows.slice(-1))
  assert.doesNotMatch(JSON.stringify(await user(history)), /private-agent/)
  assert.deepEqual(await user(revoke, { actor, scope: 'others' }), { count: 2, signedOut: false })
  await phone(history, undefined, 401)
  await third(devices, undefined, 401)
  assert.equal((await user(devices)).total, 1)
  await phone('auth/login', credentials)
  await user('auth/password', { actor, oldPassword: password, password: password + '!' })
  assert.equal((await user(history)).rows[0].method, 'renew')
  await phone(devices, undefined, 401)
  assert.deepEqual(await user(revoke, { actor, scope: 'all' }), { count: 1, signedOut: true })
  await user(devices, undefined, 401)
  assert.equal((await admin('auth/devices?actor=' + owner)).total, 1)
}

test('SQLite: private devices, login history, paging and revocation', () => activity())
test('PostgreSQL: private devices, login history, paging and revocation', isolated, async t => {
  const { url } = await temporaryCluster(t)
  await activity(url)
})

for (const [mode, tail] of [['direct', ''], ['signed', ''], ['web', ', 172.19.0.1']]) {
  test(mode + ': login history keeps the entry IP while devices follow the latest trusted client', async t => {
    const direct = mode === 'direct'
    const proxyHops = direct ? 0 : Number(parseEnv(readFileSync(
      new URL(`../../deploy/https-${mode}.env`, import.meta.url), 'utf8')).SIB_TRUST_PROXY_HOPS)
    const service = await startService({ filename: ':memory:', port: 0, proxyHops })
    t.after(() => service.close())
    const headers = { 'content-type': 'application/json', 'x-real-ip': '192.0.2.99' }
    async function request(path, ip, body, status = 200) {
      const res = await fetch(service.url + '/team/api/auth/' + path, {
        method: body ? 'POST' : 'GET', body: JSON.stringify(body),
        headers: { ...headers, 'x-forwarded-for': '192.0.2.99, ' + ip + tail },
      })
      assert.equal(res.status, status)
      if (res.headers.has('set-cookie')) headers.cookie = res.headers.get('set-cookie').split(';')[0]
      return res.json()
    }
    const login = 'ip-test'
    const { member } = await request('register', '203.0.113.41', { login, password, name: '周宁' })
    await request('login', '[2001:db8::9]:55101', { login, password: 'wrong' }, 401)
    const { rows: devices } = await request('devices?actor=' + member, '198.51.100.8:52000')
    const { rows: history } = await request('login-history?actor=' + member, '198.51.100.8:52001')
    assert.equal(devices[0].ip, direct ? '127.0.0.1' : '198.51.100.8')
    assert.deepEqual(history.map(row => [row.result, row.ip]), [
      ['failed', direct ? '127.0.0.1' : '2001:db8::9'],
      ['success', direct ? '127.0.0.1' : '203.0.113.41'],
    ])
  })
}

test('SQLite: existing sessions receive stable public IDs without invented history', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE accounts (member INTEGER PRIMARY KEY);
    CREATE TABLE sessions (digest TEXT PRIMARY KEY, member INTEGER NOT NULL, expires INTEGER NOT NULL);
    INSERT INTO sessions VALUES ('legacy', 1, 1234)`)
  sqliteLoginSchema(db)
  const before = db.prepare('SELECT * FROM sessions').get()
  assert.match(before.sid, /^[a-f0-9]{32}$/)
  assert.equal(before.started, null)
  assert.equal(before.device, null)
  sqliteLoginSchema(db)
  assert.deepEqual(db.prepare('SELECT * FROM sessions').get(), before)
  assert.equal(db.prepare('SELECT count(*) AS n FROM login_history').get().n, 0)
})
