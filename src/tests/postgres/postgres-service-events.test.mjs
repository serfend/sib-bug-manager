import assert from 'node:assert/strict'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { startService } from '../../api/service.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

delete process.env.SIB_SETUP_KEY
delete process.env.SIB_ATTACHMENT_ROOT
delete process.env.SIB_TEAM_POSTGRES_URL
const admin = { login: 'owner', name: 'Owner', project: 'Project', password: 'events-test-only' }

function session() {
  let cookie = ''
  async function request(service, path, body, status = 200) {
    const res = await fetch(service.url + '/team/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: Buffer.isBuffer(body)
        ? { cookie, 'Content-Type': 'application/octet-stream', 'X-Sib-Filename': 'private.log' }
        : { cookie, 'Content-Type': 'application/json' },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
    })
    assert.equal(res.status, status, path + ': ' + res.status)
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    return res.json()
  }
  return { request, events: (service) => stream(service, cookie) }
}

async function stream(service, cookie) {
  const controller = new AbortController()
  const res = await fetch(service.url + '/team/api/events', {
    headers: { cookie: cookie || '' },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
  })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type'), /text\/event-stream/)
  const frames = []
  let ended = false
  async function read() {
    let buffer = ''
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk
      const parts = buffer.split('\n\n')
      buffer = parts.pop()
      frames.push(...parts.filter((frame) => !frame.startsWith(':')))
    }
    ended = true
  }
  const done = read()
  done.catch(() => { ended = true })
  async function next(expected = 'sync') {
    const deadline = Date.now() + 4000
    while (!frames.length && !ended && Date.now() < deadline) await delay(10)
    assert.equal(frames.shift(), 'data: ' + expected)
  }
  await next()
  return { frames, next, done, close: () => controller.abort() }
}

test('SQLite compatibility: SSE initial refresh, reconnect and session expiry', async () => {
  const server = await startService({ filename: ':memory:', port: 0 })
  try {
    const owner = session()
    assert.equal((await fetch(server.url + '/api/events')).status, 401)
    await owner.request(server, 'auth/register', admin)
    const team = await owner.events(server)
    const change = { kind: 'create', project: 1, fields: { title: 'not on the wire' } }
    await owner.request(server, 'changes', change)
    await team.next()
    team.close()
    await owner.request(server, 'changes', change)
    const resumed = await owner.events(server)
    assert.equal((await owner.request(server, 'workspace')).issues.length, 2)
    await owner.request(server, 'auth/logout', {})
    await resumed.next('expired')
    await resumed.done
  } finally {
    await server.close()
  }
})

test('shared PostgreSQL: HTTP write, peer SSE and cursor refresh, ACL change, session expiry, other DB', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const { default: pg } = await import('pg')
  const db = new pg.Client({ connectionString: url })
  await db.connect()
  try {
    await db.query('CREATE DATABASE isolated_team')
  } finally {
    await db.end()
  }
  const services = []
  async function start(name, teamPostgresUrl = url, teamEventTransport) {
    const server = await startService({
      filename: join(root, name + '.sqlite'), port: 0, teamPostgresUrl, teamEventTransport,
    })
    services.push(server)
    return server
  }
  try {
    const a = await start('a')
    const owner = session(), dev = session(), other = session()
    await owner.request(a, 'auth/register', admin)
    await owner.request(a, 'changes', { kind: 'project', name: 'restricted' })
    const role = '开发工程师'
    const { code } = await owner.request(a, 'admin/invites', { project: 1, role })
    const { member } = await dev.request(a, 'auth/register', {
      login: 'dev', name: 'Dev', password: admin.password, code,
    })
    const b = await start('b')
    const otherUrl = new URL('/isolated_team', url).href
    const bootstrap = await start('bootstrap', otherUrl)
    await other.request(bootstrap, 'auth/register', admin)
    await bootstrap.close()
    const c = await start('c', otherUrl)
    await session().request(b, 'events', undefined, 401)
    await dev.request(c, 'events', undefined, 401)
    const isolatedEvents = await other.events(c)
    assert.equal((await fetch(b.url + '/api/events')).status, 401)
    const local = await owner.events(a)
    const remote = await dev.events(b)
    const initial = await dev.request(a, 'sync')
    const create = (project, title) => owner.request(a, 'changes', { kind: 'create', project, fields: { title } })
    const { result: id } = await create(1, 'visible')
    await remote.next()
    await local.next()
    const visible = await dev.request(b, 'sync?cursor=' + initial.cursor)
    assert.equal(visible.type, 'delta')
    assert.deepEqual(visible.issues.map((i) => i.id), [id])
    await owner.request(a, 'issues/' + id + '/attachments', Buffer.from('private attachment'), 201)
    await remote.next()
    await local.next()
    const attached = await dev.request(b, 'sync?cursor=' + visible.cursor)
    assert.equal(attached.type, 'delta')
    assert.equal(attached.issues[0].rev, visible.issues[0].rev)
    assert.match(attached.issues[0].history.at(-1).action, /private\.log/)
    const { result: hidden } = await create(2, 'private')
    await local.next()
    await dev.request(a, 'changes', {
      kind: 'edit', fields: { priority: 0 }, targets: [{ id, rev: 1 }, { id: hidden, rev: 1 }],
    }, 404)
    const restricted = await dev.request(b, 'sync?cursor=' + attached.cursor)
    assert.ok(!(restricted.issues || []).some((i) => i.id === hidden))
    assert.equal((await dev.request(b, 'workspace')).issues[0].rev, 1)
    await delay(100)
    assert.deepEqual(local.frames, [])
    assert.deepEqual(remote.frames, [])
    remote.close()
    const witness = await owner.events(b)
    await create(1, 'while offline')
    await local.next()
    await witness.next()
    witness.close()
    const resumed = await dev.events(b)
    const catchup = await dev.request(b, 'sync?cursor=' + restricted.cursor)
    assert.equal(catchup.issues[0].title, 'while offline')
    await owner.request(a, 'admin/member', { id: member, role, projects: [2] })
    await resumed.next()
    const changed = await dev.request(b, 'sync?cursor=' + catchup.cursor)
    assert.equal(changed.type, 'reset')
    assert.deepEqual(changed.issues.map((i) => i.id), [hidden])
    await owner.request(a, 'admin/member', { id: member, role, projects: [] })
    await resumed.next('expired')
    await resumed.done
    await dev.request(b, 'sync', undefined, 401)
    await dev.request(b, 'events', undefined, 401)
    const oldLogin = await owner.events(b)
    await owner.request(a, 'auth/login', admin)
    await oldLogin.next('expired')
    await oldLogin.done
    await owner.request(b, 'workspace')

    await t.test('a replacement transport catches writes between HTTP startup and subscription', async () => {
      const ready = Promise.withResolvers()
      const sent = []
      let stopped = false
      const late = await start('late', url, {
        listen: () => ready.promise,
        publish: (origin) => sent.push(origin),
      })
      try {
        const subscriber = await owner.events(late)
        await create(1, 'during startup')
        ready.resolve(() => { stopped = true })
        await subscriber.next()
        assert.deepEqual(sent, [])
        await owner.request(late, 'changes', { kind: 'seen' })
        await subscriber.next()
        assert.equal(sent.length, 1)
        assert.match(sent[0], /^[a-f0-9-]{36}$/)
      } finally {
        ready.resolve(() => {})
        await late.close({ drain: true })
      }
      assert.ok(stopped)
    })
    assert.deepEqual(isolatedEvents.frames, [])
  } finally {
    await Promise.all(services.map((service) => service.close()))
  }
})
