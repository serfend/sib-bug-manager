import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { createFeishuNotifier } from '../../api/notifications/feishu.mjs'
import { startService } from '../../api/service.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const webhook = 'https://open.feishu.cn/open-apis/bot/v2/hook/mock-only'
const bot = { projects: [1], webhook }
const config = JSON.stringify([bot])
const event = { id: 42, project: 1, rev: 1, created: true }
const ok = () => Response.json({ code: 0 })

async function until(done) {
  for (let n = 0; n < 300; n++) {
    if (done()) return
    await wait(5)
  }
  assert.fail('模拟通知未按时到达')
}

test('Feishu is opt-in; malformed, ambiguous and non-official bindings fail closed without exposing values', () => {
  const warnings = []
  const options = { request: assert.fail, warn: (...args) => warnings.push(args) }
  for (const value of [undefined, '', '[]']) assert.equal(createFeishuNotifier(value, options), undefined)
  assert.deepEqual(warnings, [])
  const invalid = [
    '{', '{}', [null], [bot, bot], [bot, { ...bot, webhook: webhook + '-other' }],
    [bot, { ...bot, projects: [2] }], [{ ...bot, extra: 'test-only' }],
    ...[[], [0], ['1'], ['*'], [1.5], [2, 2], null].map((projects) => [{ ...bot, projects }]),
    ...['', null, 'bad\nsecret'].map((secret) => [{ ...bot, secret }]),
    ...['http://intranet.test', 'https://user:pass@host.test', 'https://host.test/path',
      'https://host.test/?code=mock', 'https://host.test/#invite=mock'].map((origin) => [{ ...bot, origin }]),
    ...[
      webhook.replace('https:', 'http:'), webhook.replace('.cn', '.cn.evil.test'),
      webhook.replace('.cn', '.cn@evil.test'), webhook.replace('.cn', '.cn:8443'),
      webhook.replace('open.feishu.cn', '127.0.0.1'), webhook.replace('/v2/', '/v1/'),
      webhook + '/..', webhook + '#fragment', webhook + '?access_token=mock', webhook + '%2Fmore',
    ].map((value) => [bot, { projects: [2], webhook: value }]),
  ]
  for (const item of invalid) {
    const value = typeof item === 'string' ? item : JSON.stringify(item)
    assert.equal(createFeishuNotifier(value, options), undefined)
  }
  assert.deepEqual(warnings, invalid.map(() => ['飞书通知：SIB_FEISHU_BOTS 配置无效，已停用']))
})

test('Feishu signs only configured groups, routes by numeric project, coalesces and deduplicates revisions', async (t) => {
  t.mock.method(Date, 'now', () => 1700000000123)
  const calls = []
  const other = webhook + '-other'
  const notifier = createFeishuNotifier(JSON.stringify([
    { ...bot, secret: 'test-only', origin: 'https://tracker.test/' },
    { projects: [2, 3], webhook: other },
  ]), {
    intervalMs: 1,
    request: async (url, options) => {
      calls.push({ url, ...options, body: JSON.parse(options.body) })
      return ok()
    },
  })
  t.after(() => notifier.close())
  notifier.enqueue([
    { ...event, title: 'private', description: 'secret', action: 'sensitive', assignment: 'assign' },
    event,
    { ...event, id: 50, project: 2 },
    { ...event, id: 51, project: 3 },
    { ...event, id: 52, project: 4 },
  ])
  await until(() => calls.length === 2)
  for (const call of calls) {
    assert.equal(call.method, 'POST')
    assert.equal(call.redirect, 'error')
    assert.deepEqual(call.headers, { 'Content-Type': 'application/json' })
    assert.ok(call.signal instanceof AbortSignal)
  }
  assert.deepEqual(calls.find((c) => c.url === webhook).body, {
    timestamp: '1700000000', sign: 'r1vXCpf/RWWqnp7i+VDfr462uSBkPLleHFEFsHCWnD0=',
    msg_type: 'text', content: { text: 'SIB-42 新建缺陷，已指派 https://tracker.test/team#42' },
  })
  assert.deepEqual(calls.find((c) => c.url === other).body, {
    msg_type: 'text', content: { text: 'SIB-50 新建缺陷\nSIB-51 新建缺陷' },
  })
  notifier.enqueue([event, { project: 1, id: 42, rev: 2, assignment: 'unassign' }])
  await until(() => calls.length === 3)
  assert.equal(calls[2].body.content.text, 'SIB-42 取消指派 https://tracker.test/team#42')
})

test('Feishu bounds bursts and keeps batches under 20 KB', async (t) => {
  const batches = [], warnings = []
  const notifier = createFeishuNotifier(config, {
    intervalMs: 1, warn: (message) => warnings.push(message),
    request: async (_, { body }) => {
      batches.push(body)
      return ok()
    },
  })
  t.after(() => notifier.close())
  notifier.enqueue(Array.from({ length: 201 }, (_, index) => ({ ...event, id: index + 1 })))
  await until(() => batches.length === 10)
  assert.ok(batches.every((body) => Buffer.byteLength(body) < 20000))
  assert.equal(batches.flatMap((body) => JSON.parse(body).content.text.split('\n')).length, 200)
  assert.deepEqual(warnings, ['飞书通知：队列已满，已丢弃超量通知'])
})

test('a stalled bot cannot block another group; closing cancels pending requests and drops queued work', async (t) => {
  const calls = [], warnings = []
  const other = webhook + '-other'
  const notifier = createFeishuNotifier(JSON.stringify([bot, { projects: [2], webhook: other }]), {
    warn: (message) => warnings.push(message),
    request: async (url, { signal }) => {
      calls.push({ url, signal })
      if (url === other) return ok()
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error(webhook))))
    },
  })
  t.after(() => notifier.close())
  notifier.enqueue([event])
  await until(() => calls.length === 1)
  notifier.enqueue([{ ...event, id: 43 }, { ...event, project: 2, id: 44 }])
  await until(() => calls.length === 2)
  assert.equal(calls[0].signal.aborted, false)
  notifier.close()
  assert.equal(calls[0].signal.aborted, true)
  notifier.enqueue([{ ...event, id: 45 }])
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls.map(({ url }) => url), [webhook, other])
  assert.deepEqual(warnings, [])
})

test('Feishu does not retry ambiguous failures, aborts timeouts and logs no request or response data', async (t) => {
  const calls = [], warnings = []
  const notifier = createFeishuNotifier(config, {
    intervalMs: 1, timeoutMs: 30, warn: (...args) => warnings.push(args),
    request: async (_, { signal, body }) => {
      calls.push(JSON.parse(body).content.text)
      switch (calls.length) {
        case 1: throw Error(webhook)
        case 2: return Response.json({ code: 19022, msg: webhook })
        case 3: return Response.json({ code: 0 }, { status: 503 })
        case 4: return new Response('bad JSON: ' + webhook)
        case 5: return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error(webhook))))
        default: return ok()
      }
    },
  })
  t.after(() => notifier.close())
  for (let id = 1; id <= 5; id++) {
    notifier.enqueue([{ ...event, id }])
    await until(() => warnings.length === id)
  }
  notifier.enqueue([event, { ...event, id: 5 }])
  await until(() => calls.length === 6)
  assert.deepEqual(calls, [1, 2, 3, 4, 5, 42].map((id) => 'SIB-' + id + ' 新建缺陷'))
  assert.deepEqual(warnings, [
    ['飞书通知：请求失败'], ['飞书通知：机器人未确认成功'], ['飞书通知：机器人未确认成功'],
    ['飞书通知：请求失败'], ['飞书通知：请求超时'],
  ])
})

async function checkCommits(teamPostgresUrl) {
  delete process.env.SIB_SETUP_KEY
  delete process.env.SIB_ATTACHMENT_ROOT
  const services = [], lines = [], warnings = []
  const blocked = Promise.withResolvers()
  async function start() {
    const issueNotifications = createFeishuNotifier(config, {
      intervalMs: 1, timeoutMs: 10000, warn: (message) => warnings.push(message),
      request: async (_, { body }) => {
        const first = !lines.length
        lines.push(...JSON.parse(body).content.text.split('\n'))
        if (first) return blocked.promise
        return ok()
      },
    })
    const service = await startService({ filename: ':memory:', port: 0, issueNotifications, teamPostgresUrl })
    services.push(service)
    return service
  }
  let cookie = ''
  async function call(server, path, body, status = 200) {
    const file = Buffer.isBuffer(body)
    const response = await fetch(server.url + '/team/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie, 'Content-Type': file ? 'application/octet-stream' : 'application/json',
        'X-Sib-Filename': 'private-sample.log',
      },
      body: file ? body : JSON.stringify(body), signal: AbortSignal.timeout(5000),
    })
    assert.equal(response.status, status, path)
    const set = response.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    return response.json()
  }
  try {
    const a = await start()
    const peer = teamPostgresUrl ? await start() : a
    const change = (body, status, server = a) => call(server, 'changes', body, status)
    const { member } = await call(a, 'auth/register', {
      name: '保密姓名', login: 'mock-admin', password: 'mock-only-password', project: '保密项目',
    })
    await change({ kind: 'project', name: '不推送' })
    const initial = await call(peer, 'sync')
    const create = (project, fields) => change({
      kind: 'create', project, fields: { title: '保密标题', description: '保密样品', ...fields },
    })
    const { result: id } = await create(1)
    await until(() => lines.length === 1)
    // The first request is still pending. Neither subsequent writes nor incremental reads can wait for it.
    const { result: hidden } = await create(2)
    const { result: second } = await create(1, { owner: member })
    const delta = await call(peer, 'sync?cursor=' + initial.cursor)
    assert.equal(delta.type, 'delta')
    assert.deepEqual(delta.issues.map((i) => i.id).sort(), [id, hidden, second].sort())
    assert.doesNotMatch(JSON.stringify(delta), /mock-only|webhook|assignment/)
    const target = { id, rev: 1 }
    await change({
      kind: 'edit', targets: [target, { id: hidden, rev: 99 }], fields: { owner: member },
    }, 409)
    assert.equal((await call(peer, 'workspace')).issues.find((i) => i.id === id).owner, 0)
    const startWork = { kind: 'edit', targets: [target], fields: { state: 1 } }
    await change(startWork)
    await change(startWork, 409, peer)
    await change({ kind: 'edit', targets: [{ id, rev: 2 }], fields: { owner: member, state: 1 } })
    await change({ kind: 'edit', targets: [{ id, rev: 2 }], fields: { title: '保密字段', owner: member } })
    await change({ kind: 'comment', targets: [target], text: '保密评论' })
    await change({ kind: 'watch', targets: [target], watch: false })
    await call(a, 'issues/' + id + '/attachments', Buffer.from('private contents'), 201)
    await change({
      kind: 'edit', project: 1, fields: { owner: 0 }, targets: [{ id: second, rev: 1 }],
    })
    // A client cannot route the other project's assignment into this group.
    await change({
      kind: 'edit', project: 1, fields: { owner: member },
      targets: [{ id: second, rev: 2 }, { id: hidden, rev: 1 }],
    })
    assert.deepEqual(lines, ['SIB-' + id + ' 新建缺陷'])
    blocked.reject(Error(webhook))
    await until(() => lines.length >= 5)
    await change({ kind: 'edit', project: 2, targets: [{ id, rev: 3 }], fields: { state: 2 } }, 200, peer)
    await until(() => lines.length >= 6)
    assert.deepEqual(lines, [
      'SIB-' + id + ' 新建缺陷',
      'SIB-' + second + ' 新建缺陷，已指派',
      'SIB-' + id + ' 已指派，状态：待处理 → 处理中',
      'SIB-' + second + ' 取消指派',
      'SIB-' + second + ' 已指派',
      'SIB-' + id + ' 状态：处理中 → 待验证',
    ])
    assert.deepEqual(warnings, ['飞书通知：请求失败'])
    const updated = await call(a, 'sync?cursor=' + delta.cursor)
    assert.equal(updated.issues.find((i) => i.id === id).state, 2)
  } finally {
    blocked.resolve(ok())
    await Promise.all(services.map((server) => server.close()))
  }
}

test('SQLite: publish only committed events without affecting writes or sync', () => checkCommits())
test('PostgreSQL: only the writing instance publishes, including across revision conflicts', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  await checkCommits(url)
})
