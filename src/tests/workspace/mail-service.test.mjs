import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import test from 'node:test'
import nodemailer from 'nodemailer'
import { createMailService, isMailAddress } from '../../api/notifications/mail.mjs'

const input = {
  enabled: false, host: 'smtp.example.org', port: 465, secure: true, user: 'sender',
  from: 'notify@example.org', senderName: 'SibTrack 测试', origin: 'https://team.example.org/',
  password: 'fake-smtp-password', revision: 0,
}
const message = { to: 'notify+test@example.org', subject: 'SibTrack 通知', text: '测试' }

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
