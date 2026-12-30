import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import test from 'node:test'
import nodemailer from 'nodemailer'
import { createMailService, isMailAddress } from '../../api/notifications/mail.mjs'
import { codeMail, defaultPolicies, sampleMail } from '../../shared/mail-policies.mjs'
import { mailAvailable } from '../../api/notifications/mail.mjs'

const input = {
  enabled: false, host: 'smtp.example.org', port: 465, secure: true, user: 'sender',
  from: 'notify@example.org', senderName: 'SibTrack 测试', origin: 'https://team.example.org/',
  password: 'fake-smtp-password', revision: 0,
}
const message = { to: 'notify+test@example.org', subject: 'SibTrack 通知', text: '测试' }

const secondary = {
  id: 'a-backup', name: '备用账号', enabled: true, host: 'backup.example.org', port: 587, secure: false,
  user: 'backup', from: 'backup@example.org', password: 'second-password', senderName: '备用发件人',
}
const routing = {
  primaryEnabled: true, accounts: [secondary],
  pools: [{ id: 'p-notices', name: '通知池', members: ['primary', secondary.id] }],
  routes: { default: 'p-notices', codes: secondary.id, login: 'primary', assigned: secondary.id },
}

function fixture() {
  let saved
  const storage = {
    config: async () => saved,
    async saveConfig(session, revision, data) {
      assert.equal(session, 'admin')
      if (revision !== (saved?.revision ?? 0)) throw Object.assign(Error(), { status: 409 })
      saved = data
    },
  }
  const sent = []
  const options = { key: randomBytes(32), storage, send: async (config, mail) => sent.push({ config, mail }) }
  return { options, storage, sent, mail: createMailService(options) }
}

test('mail credentials stay private and cannot follow changes of SMTP destination', async () => {
  const { mail, options, storage, sent } = fixture()
  assert.equal((await mail.settings()).hasPassword, false)
  const saved = await mail.save('admin', input)
  assert.deepEqual(saved, await mail.settings())
  assert.equal(saved.hasPassword, true)
  assert.equal(saved.origin, 'https://team.example.org')
  assert.doesNotMatch(JSON.stringify(saved), /credential|fake-smtp-password|"password"/)
  assert.doesNotMatch(JSON.stringify(await storage.config()), /fake-smtp-password/)
  await assert.rejects(mail.send(message, 1), { status: 409 })
  await mail.test(message.to, 1)
  assert.equal(sent[0].config.password, input.password)
  assert.equal(sent[0].mail.to, message.to)
  for (const edit of [{ host: 'smtp2.example.org' }, { port: 587 }, { secure: false }, { user: 'new' }]) {
    await assert.rejects(mail.save('admin', { ...saved, ...edit }), { status: 400 })
  }
  const next = await mail.save('admin', { ...saved, enabled: true, password: '' })
  await assert.rejects(mail.test(message.to, 1), { status: 409 })
  await assert.rejects(mail.send(message, 1), { status: 409 })
  await assert.rejects(mail.save('admin', saved), { status: 409 })
  await createMailService(options).send(message, 2)
  assert.deepEqual(sent[1].mail, message)
  const noKey = createMailService({ ...options, key: undefined })
  assert.equal((await noKey.settings()).keyReady, false)
  await assert.rejects(noKey.save('admin', next), { status: 503 })
  await assert.rejects(noKey.send(message, 2), { status: 503 })
  const rotated = createMailService({ ...options, key: randomBytes(32) })
  assert.equal((await rotated.settings()).hasPassword, false)
  await assert.rejects(rotated.send(message, 2), { status: 409 })
  await rotated.save('admin', { ...next, password: 'new-password' })
  const data = await storage.config()
  data.host = 'another.example.org'
  await assert.rejects(rotated.send(message, 3), { status: 409 })
  assert.equal(sent.length, 2)
})

test('mail configuration validates SMTP fields, strict origins and single mailboxes', async () => {
  const { mail } = fixture()
  assert.equal(isMailAddress(message.to), true)
  for (const to of [null, {}, 'admin', 'a@b', '.x@y.com', 'a..b@x.org', 'b@-x.org', 'A <x@y.com>',
    'a@example.org,b@example.org', 'x@y.com\r\nBcc:z@example.org', 'a'.repeat(65) + '@b.org']) {
    assert.equal(isMailAddress(to), false)
  }
  for (const edit of [
    { enabled: 1 }, { secure: 'false' }, { host: 'https://smtp.example.org' }, { user: ' ' },
    { port: 1.5 }, { port: 65536 }, { port: 0 }, { from: 'invalid' }, { senderName: 'A\nB' },
    { password: '' }, { password: '\0' }, { origin: 'https://name@example.org' },
    { origin: 'https://example.org/team' }, { origin: 'javascript:alert(1)' },
  ]) await assert.rejects(mail.save('admin', { ...input, ...edit }), { status: 400 })
  assert.equal((await mail.settings()).revision, 0)
})

test('concurrent saves use the same base revision and only one configuration takes effect', async () => {
  const { mail, options } = fixture()
  const peer = createMailService(options)
  const results = await Promise.allSettled([
    mail.save('admin', input),
    peer.save('admin', { ...input, host: 'alternative.example.org' }),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409)
  assert.equal((await peer.settings()).revision, 1)
})

test('templates can be saved before SMTP and survive legacy updates, restart and scene tests', async () => {
  const { mail, options, sent } = fixture()
  const policies = structuredClone(defaultPolicies)
  policies.status.subject = '{{发件人}}：{{缺陷编号}} → {{新状态}}'
  policies.status.body = '从 {{原状态}} 变更为 {{新状态}}'
  policies.status.trigger = 'accept'
  policies.login.body = '来自 {{发件人}}'
  const draft = await mail.save('admin', { policies, revision: 0 })
  assert.equal(draft.hasPassword, false)
  assert.equal(draft.enabled, false)
  await assert.rejects(mail.test(message.to, 1, 'status'), { status: 409 })
  await mail.save('admin', { ...input, revision: 1 })
  const restored = await createMailService(options).settings()
  assert.deepEqual(restored.policies, policies)
  await assert.rejects(mail.test(message.to, 2, 'other'), { status: 400 })
  await mail.test(message.to, 2, 'status')
  const example = sampleMail('status', restored)
  assert.equal(sent[0].mail.subject, '【测试】SibTrack 测试：SIB-42 → 已关闭')
  assert.ok(sent[0].mail.text.startsWith(example.text))
  await mail.test(message.to, 2, 'login')
  assert.match(sent[1].mail.text, /000000，5 分钟内有效.*请勿向任何人透露。.*\n\n来自 SibTrack 测试/)
  const real = codeMail('login', '012345', restored)
  assert.match(real.text, /012345，5 分钟内有效/)
  assert.doesNotMatch(real.subject, /012345/)
})

test('invalid templates, unknown triggers, header injection and code interpolation are rejected atomically', async () => {
  const { mail } = fixture()
  for (const [key, edit] of [
    ['assigned', { subject: 'hi\r\nBcc: other@example.org' }], ['assigned', { body: '{{新状态}}' }],
    ['mentioned', { enabled: 1 }], ['mentioned', { trigger: 'create' }], ['status', { trigger: 'constructor' }],
    ['status', { body: '   ' }], ['status', { body: 'x'.repeat(2001) }], ['assigned', { link: 'no' }],
    ['login', { enabled: false }], ['login', { subject: '{{验证码}}' }], ['verify', { body: '{{code}}' }],
    ['assigned', { body: '{{缺陷编号}' }], ['status', { recipients: ['other@example.org'] }],
  ]) {
    const policies = structuredClone(defaultPolicies)
    Object.assign(policies[key], edit)
    await assert.rejects(mail.save('admin', { ...input, policies }), { status: 400 })
  }
  assert.equal((await mail.settings()).revision, 0)
})

test('test email rate limit includes failures; shared SMTP errors never echo server replies', async () => {
  const { options } = fixture()
  const mail = createMailService({ ...options, send: async () => {
    throw Object.assign(Error(input.password + message.to), { code: 'EAUTH' })
  } })
  await mail.save('admin', { ...input, enabled: true })
  for (let i = 0; i < 5; i++) {
    await assert.rejects(mail.test(message.to, 1), { status: 502, message: 'SMTP 认证失败，请检查账号和授权码' })
  }
  await assert.rejects(mail.test(message.to, 1), { status: 429 })
  await assert.rejects(mail.send(message, 1), { status: 502, message: 'SMTP 认证失败，请检查账号和授权码' })
})

test('SMTP transport pins TLS and sends a bounded plain-text message to one recipient', async (t) => {
  const { storage } = fixture()
  let transport, envelope, closed = false
  t.mock.method(nodemailer, 'createTransport', (config) => {
    transport = config
    return { sendMail: async (data) => { envelope = data }, close: () => { closed = true } }
  })
  const mail = createMailService({ storage, key: randomBytes(32) })
  await mail.save('admin', { ...input, enabled: true })
  await mail.send(message, 1)
  assert.ok(transport.secure && transport.tls.rejectUnauthorized && transport.forceAuth)
  assert.ok(transport.disableFileAccess && transport.disableUrlAccess)
  assert.deepEqual(transport.auth, { user: input.user, pass: input.password })
  assert.deepEqual(envelope.from, { name: input.senderName, address: input.from })
  assert.equal(envelope.to.address, message.to)
  assert.equal(envelope.text, message.text)
  assert.ok(envelope.signal instanceof AbortSignal && closed)
})

test('SMTP refuses plaintext delivery when a local server rejects STARTTLS', async (t) => {
  const commands = []
  const server = createServer((socket) => {
    socket.write('220 localhost test\r\n')
    socket.setEncoding('utf8').on('data', (data) => {
      commands.push(data.split(/\s/)[0])
      if (data.startsWith('EHLO ')) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n')
      else socket.end('500 unsupported\r\n')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { storage } = fixture()
  const mail = createMailService({ storage, key: randomBytes(32) })
  await mail.save('admin', { ...input, host: '127.0.0.1', port: server.address().port, secure: false })
  await assert.rejects(mail.test(message.to, 1), { status: 502 })
  assert.deepEqual(commands, ['EHLO', 'STARTTLS'])
})

test('SMTP sends both alternatives for saved rich templates, including the test disclaimer', async t => {
  const { storage } = fixture()
  const envelopes = []
  t.mock.method(nodemailer, 'createTransport', () => ({
    sendMail: async data => envelopes.push(data), close() {},
  }))
  const mail = createMailService({ storage, key: randomBytes(32) })
  const policies = structuredClone(defaultPolicies)
  Object.assign(policies.assigned, { format: 'markdown', body: '**{{缺陷编号}}** 请处理' })
  await mail.save('admin', { ...input, policies, enabled: true })
  await mail.test(message.to, 1, 'assigned')
  await mail.send({ to: message.to, scene: 'assigned', render: context => sampleMail('assigned', context) }, 1)
  assert.equal(envelopes.length, 2)
  for (const envelope of envelopes) {
    assert.match(envelope.html, /<strong>SIB-42<\/strong> 请处理/)
    assert.match(envelope.text, /^SIB-42 请处理/)
  }
  for (const key of ['html', 'text']) {
    assert.match(envelopes[0][key], /这是场景测试邮件/)
    assert.doesNotMatch(envelopes[1][key], /这是场景测试邮件/)
  }
})

test('per-account secrets are private, bound to identity and endpoint, and survive legacy saves', async () => {
  const { mail, storage, options } = fixture()
  const saved = await mail.save('admin', { ...input, enabled: true, routing })
  assert.doesNotMatch(JSON.stringify(saved), /password"|second-password|credential|fake-smtp/)
  assert.doesNotMatch(JSON.stringify(await storage.config()), /second-password|fake-smtp/)
  assert.ok(saved.routing.accounts[0].hasPassword)
  for (const edit of [{ host: 'changed.example.org' }, { port: 465 }, { user: 'other' }, { secure: true }]) {
    const next = structuredClone(saved)
    Object.assign(next.routing.accounts[0], edit)
    await assert.rejects(mail.save('admin', next), { status: 400 })
  }
  const clone = structuredClone(saved)
  clone.routing.accounts.push({ ...clone.routing.accounts[0], id: 'a-other', name: '另一账号' })
  await assert.rejects(mail.save('admin', clone), { status: 400 })
  const next = await mail.save('admin', { ...input, enabled: true, revision: 1 })
  assert.deepEqual(next.routing, saved.routing)
  const restored = await createMailService(options).settings()
  assert.equal(mailAvailable(restored, 'verify'), true)
  assert.equal(mailAvailable({ ...restored, hasPassword: false }, 'login'), false)
  assert.equal(mailAvailable({ ...restored, hasPassword: false }, 'mentioned'), true)
})

test('routing rejects dangling, empty, cyclic and duplicate account pools, invalid scopes and disabled targets', async () => {
  const { mail } = fixture()
  for (const mutate of [
    r => { r.pools[0].members = [] }, r => { r.pools[0].members = ['p-notices'] },
    r => { r.pools[0].members = ['primary', 'primary'] }, r => { r.pools[0].members = ['unknown'] },
    r => { r.accounts.push(secondary) }, r => { r.accounts[0].enabled = false },
    r => { r.accounts[0].name = '主账号' }, r => { r.routes.unknown = 'primary' },
    r => { r.routes.assigned = 'missing' }, r => { r.primaryEnabled = false },
    r => { r.routes = null }, r => { r.accounts = [] },
  ]) {
    const bad = structuredClone(routing)
    mutate(bad)
    await assert.rejects(mail.save('admin', { ...input, routing: bad }), { status: 400 })
  }
  assert.equal((await mail.settings()).revision, 0)
})

test('delivery observes scene, group and default routes, re-renders on fallback and skips disabled accounts', async () => {
  const { options } = fixture()
  const attempts = []
  const mail = createMailService({ ...options, send: async (smtp, msg) => {
    assert.equal(smtp.password, smtp.user === 'backup' ? secondary.password : input.password)
    attempts.push([smtp.user, msg.subject])
    if (smtp.user === 'sender') throw Object.assign(Error('private error'), { code: 'EAUTH' })
  } })
  const saved = await mail.save('admin', { ...input, enabled: true, routing })
  const outgoing = scene => ({ to: message.to, scene, render: ctx => ({ subject: ctx.senderName, text: 'body' }) })
  await mail.send(outgoing('mentioned'), 1)
  await mail.send(outgoing('verify'), 1)
  await mail.send(outgoing('assigned'), 1)
  await assert.rejects(mail.send(outgoing('login'), 1), { status: 502 })
  assert.deepEqual(attempts, [
    ['sender', input.senderName], ['backup', secondary.senderName], ['backup', secondary.senderName],
    ['backup', secondary.senderName], ['sender', input.senderName],
  ])
  const result = await mail.test(message.to, 1, undefined, 'p-notices')
  assert.deepEqual(result, { account: '备用账号', fallback: true })
  await assert.rejects(mail.test(message.to, 1, 'login', secondary.id), { status: 400 })
  await assert.rejects(mail.test(message.to, 1, undefined, 'missing'), { status: 400 })
  const next = structuredClone(saved)
  delete next.routing.routes.login
  next.routing.primaryEnabled = false
  await mail.save('admin', next)
  attempts.length = 0
  await mail.send(outgoing('login'), 2)
  assert.deepEqual(attempts, [['backup', secondary.senderName]])
})

test('only a definite failure advances the pool; ambiguous SMTP, permanent recipient errors and stale revisions stop', async () => {
  const { options, mail } = fixture()
  const saved = await mail.save('admin', { ...input, enabled: true, routing })
  for (const [failure, retries] of [
    [{ code: 'ETIMEDOUT', timeoutType: 'CONNECT_TIMEOUT' }, true],
    [{ code: 'ESOCKET', originalCode: 'ECONNREFUSED' }, true],
    [{ code: 'EMESSAGE', responseCode: 451 }, true],
    [{ code: 'ECONNECTION', command: 'CONN' }, false],
    [{ code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' }, false],
    [{ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' }, false],
    [{ code: 'EABORT' }, false], [{}, false],
  ]) {
    let count = 0
    const sender = createMailService({ ...options, send: async () => {
      count++
      throw Object.assign(Error('confidential'), failure)
    } })
    await assert.rejects(sender.send(message, 1), error => !error.message.includes('confidential'))
    assert.equal(count, retries ? 2 : 1)
  }
  let calls = 0
  const sender = createMailService({ ...options, send: async () => {
    calls++
    await mail.save('admin', { ...saved, enabled: false })
    throw Object.assign(Error('denied'), { code: 'EAUTH' })
  } })
  await assert.rejects(sender.send(message, 1), { status: 409 })
  assert.equal(calls, 1)
})
