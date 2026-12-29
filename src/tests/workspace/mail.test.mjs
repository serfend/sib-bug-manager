import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { startService } from '../../api/service.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const config = {
  host: 'smtp.example.test', port: 465, secure: true, user: 'mailer', from: 'notify@example.test',
  senderName: 'SibTrack', origin: 'https://tracker.example.test', enabled: false, revision: 0,
}
const password = 'smtp-private-token'
const email = 'owner@example.test'
const preferences = { email, assigned: true, status: true, mentioned: true }

function client(server) {
  let cookie = ''
  let actor
  async function call(path, input, status = 200, target = server) {
    const response = await fetch(target.url + '/team/api/' + path, {
      headers: { cookie, 'Content-Type': 'application/json' },
      method: input ? 'POST' : 'GET',
      body: input && JSON.stringify({ actor, ...input }),
    })
    const result = await response.json()
    assert.equal(response.status, status, path + ': ' + result.message)
    assert.doesNotMatch(JSON.stringify(result), /smtp-private-token|credential|challenge|"digest"/)
    if (response.headers.has('set-cookie')) {
      cookie = response.headers.get('set-cookie').split(';')[0]
      actor = result.member
    }
    return result
  }
  return {
    call,
    register: async (login, code) => (await call('auth/register', {
      login, name: login, project: '内部项目', code, password: 'test-login-password',
    })).member,
  }
}

async function exercise(t, postgres = false) {
  const services = []
  t.after(() => Promise.all(services.map((server) => server.close())))
  const teamPostgresUrl = postgres ? (await temporaryCluster(t)).url : undefined
  const inbox = []
  const sent = async (count) => {
    for (let i = 0; i < 200 && inbox.length < count; i++) await wait(10)
    assert.equal(inbox.length, count)
    return inbox.at(-1)
  }
  const start = async () => {
    const server = await startService({
      filename: ':memory:', port: 0, teamPostgresUrl, mailKeyHex: '13'.repeat(32),
      sendMail: async (smtp, message) => {
        assert.equal(smtp.password, password)
        inbox.push(message)
      },
    })
    services.push(server)
    return server
  }
  const server = await start()
  const other = teamPostgresUrl ? await start() : server
  const admin = client(server)
  const member = client(other)
  await member.call('mail', undefined, 401)
  const owner = await admin.register('admin')
  const { code } = await admin.call('admin/invites', { project: 1, role: '开发工程师' })
  const id = await member.register('dev', code)
  await member.call('admin/mail', undefined, 403)
  await member.call('admin/mail/test', { to: email, revision: 0 }, 403)
  await member.call('mail/code', { email, actor: owner }, 409)
  await member.call('mail/code', { email }, 409)
  const initial = await admin.call('sync')
  const saved = await admin.call('admin/mail', { ...config, password })
  assert.equal(saved.hasPassword, true)
  assert.deepEqual(saved, await admin.call('admin/mail', undefined, 200, other))
  await admin.call('admin/mail', { ...config, password }, 409, other)
  await admin.call('admin/mail/test', { to: email, revision: 1 })
  assert.match((await sent(1)).subject, /测试/)
  const enabled = await admin.call('admin/mail', { ...config, revision: 1, enabled: true })
  assert.equal(enabled.revision, 2)
  await member.call('mail/code', { email: 'a@test.org,b@test.org' }, 400)
  await member.call('mail', preferences, 400)
  await member.call('mail/code', { email: 'owner@EXAMPLE.test' })
  await member.call('mail/code', { email }, 429, server)
  const verification = await sent(2)
  assert.equal(verification.to, email)
  const token = verification.text.match(/\d{6}/)[0]
  await member.call('mail', { ...preferences, email: 'someone@example.test', code: token }, 400)
  assert.deepEqual(await member.call('mail', { ...preferences, code: token }, 200, server),
    { available: true, ...preferences })
  assert.equal((await admin.call('mail')).email, '')
  assert.equal((await member.call('mail')).email, email)
  const delta = await admin.call('sync?cursor=' + initial.cursor)
  assert.deepEqual(delta, { type: 'delta', cursor: initial.cursor })
  for (const result of [delta, await admin.call('workspace'), await admin.call('admin/users')])
    assert.doesNotMatch(JSON.stringify(result), /example\.test|mailer/)

  const create = (fields) => admin.call('changes', {
    kind: 'create', project: 1, fields: { title: '内部缺陷标题', ...fields },
  })
  const { result: issue } = await create({})
  const { result: second } = await create({})
  const targets = [{ id: issue, rev: 1 }]
  const assign = { kind: 'edit', fields: { owner: id }, targets }
  await admin.call('changes', { ...assign, targets: [...targets, { id: second, rev: 99 }] }, 409)
  await admin.call('changes', { ...assign, fields: { owner: id, state: 1 } })
  const message = await sent(3)
  assert.equal(message.to, email)
  assert.match(message.subject, /指派.*状态/)
  assert.ok(message.text.includes(config.origin + '/team#' + issue))
  const comment = { kind: 'comment', targets, text: '请看 @dev 内部评论' }
  await member.call('changes', comment)
  await admin.call('changes', comment, 200, other)
  assert.match((await sent(4)).subject, /提到/)
  assert.doesNotMatch(JSON.stringify(inbox), /内部|@dev/)
  await member.call('mail', { ...preferences, mentioned: false })
  await admin.call('changes', comment)
  await admin.call('changes', { kind: 'edit', fields: { state: 2 }, targets: [{ id: issue, rev: 2 }] })
  assert.match((await sent(5)).subject, /状态/)
  await member.call('mail', preferences)
  await admin.call('admin/user-status', { id, disabled: true })
  await admin.call('changes', comment)
  await wait(100)
  assert.equal(inbox.length, 5)
}

test('SQLite: verified, private reminders follow only committed changes and active accounts', exercise)
test('PostgreSQL: shared SMTP settings and verification, only the writer sends', isolated, (t) => exercise(t, true))

test('verification codes expire, have a persistent attempt limit and cannot be replayed after unlinking', async (t) => {
  let code
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const server = await startService({
    port: 0, filename: ':memory:', mailKeyHex: '01'.repeat(32),
    sendMail: async (_, { text }) => { code = text.match(/\d{6}/)[0] },
  })
  t.after(() => server.close())
  const admin = client(server)
  await admin.register('admin')
  const { call } = admin
  await call('admin/mail', { ...config, password, enabled: true })
  await call('mail/code', { email })
  now += 600000
  await call('mail', { ...preferences, code }, 400)
  await call('mail/code', { email })
  const wrong = code === '000000' ? '111111' : '000000'
  for (let i = 0; i < 5; i++) await call('mail', { ...preferences, code: wrong }, 400)
  await call('mail', { ...preferences, code }, 400)
  now += 60000
  await call('mail/code', { email })
  await call('mail', { ...preferences, code })
  await call('mail', { ...preferences, email: '' })
  await call('mail', { ...preferences, code }, 400)
  await call('mail/code', { email }, 429)
  assert.equal((await call('mail')).email, '')
})

test('SQLite: a service restart opens the saved SMTP credential with its separate local key', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sibtrack-mail-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const filename = join(root, 'test.sqlite')
  let delivered
  const start = () => startService({
    filename, port: 0, sendMail: async (smtp) => { delivered = smtp.password },
  })
  const first = await start()
  const { register, call } = client(first)
  try {
    await register('admin')
    await call('admin/mail', { ...config, password })
  } finally {
    await first.close()
  }
  assert.equal(readFileSync(filename + '.team').includes(password), false)
  const second = await start()
  try {
    await call('admin/mail/test', { to: email, revision: 1 }, 200, second)
    assert.equal(delivered, password)
  } finally {
    await second.close()
  }
})
