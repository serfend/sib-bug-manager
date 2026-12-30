import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setImmediate as tick, setTimeout as wait } from 'node:timers/promises'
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

test('SQLite: private scene settings apply to account mail, assignment availability and tests', async t => {
  const sent = []
  const service = await startService({
    filename: ':memory:', port: 0, mailKeyHex: '42'.repeat(32),
    sendMail: async (_, message) => sent.push(message),
  })
  t.after(() => service.close())
  const admin = client(service)
  await admin.register('admin')
  const { policies } = await admin.call('admin/mail')
  policies.assigned.enabled = false
  policies.verify.body = '来自 {{发件人}} 服务组'
  policies.mentioned.subject = '项目提及 {{缺陷编号}}'
  await admin.call('admin/mail', { revision: 0, policies })
  const saved = await admin.call('admin/mail', { ...config, revision: 1, enabled: true, password })
  assert.deepEqual(saved.policies, policies)
  assert.deepEqual(await admin.call('admin/mail'), saved)
  assert.deepEqual(await admin.call('mail/availability'), { available: false })
  assert.equal((await admin.call('mail')).available, true)
  assert.doesNotMatch(JSON.stringify(await admin.call('workspace')), /项目提及|服务组/)
  await admin.call('mail/code', { email })
  assert.match(sent[0].text, /\d{6}，10 分钟内有效.*\n\n来自 SibTrack 服务组/)
  await admin.call('admin/mail/test', { to: email, revision: 2, scene: 'mentioned', subject: 'ignored' })
  assert.equal(sent[1].subject, '【测试】项目提及 SIB-42')
  await admin.call('admin/mail/test', { to: email, revision: 2, scene: '__proto__' }, 400)
  assert.equal(sent.length, 2)
})

test('SQLite: binding uses its direct sender and login falls back through the security pool with one valid code', async t => {
  const sent = []
  const service = await startService({
    filename: ':memory:', port: 0, mailKeyHex: '84'.repeat(32),
    sendMail: async (smtp, message) => {
      sent.push({ from: smtp.from, ...message })
      if (smtp.user === config.user) throw Object.assign(Error('refused'), { code: 'EAUTH' })
    },
  })
  t.after(() => service.close())
  const admin = client(service)
  const actor = await admin.register('admin')
  const { policies } = await admin.call('admin/mail')
  policies.login.body = '{{发件人}}'
  const account = { ...config, id: 'a-security', name: '安全邮件', senderName: '安全中心', enabled: true,
    user: 'codes', from: 'security@example.test', password: 'private-backup' }
  const routing = { primaryEnabled: true, accounts: [account],
    pools: [{ id: 'p-codes', name: '安全验证池', members: ['primary', account.id] }],
    routes: { codes: 'p-codes', verify: account.id } }
  const saved = await admin.call('admin/mail', { ...config, password, enabled: true, policies, routing })
  assert.doesNotMatch(JSON.stringify(saved), /private-backup/)
  assert.doesNotMatch(JSON.stringify(await admin.call('workspace')), /安全验证池|security@example/)
  await admin.call('mail/code', { email })
  assert.equal(sent[0].from, account.from)
  await admin.call('mail', { ...preferences, emailLogin: true, password: 'test-login-password', code: sent[0].text.match(/\d{6}/)[0] })
  const guest = client(service)
  await guest.call('auth/login-code', { email }, 202)
  for (let i = 0; i < 100 && sent.length < 3; i++) await wait(10)
  assert.deepEqual(sent.map(item => item.from), [account.from, config.from, account.from])
  assert.ok(sent[2].text.endsWith('安全中心'))
  const code = sent[2].text.match(/\d{6}/)[0]
  assert.equal(sent[1].text.match(/\d{6}/)[0], code)
  assert.equal((await guest.call('auth/email-login', { email, code })).member, actor)
})

async function emailLogin(t, postgres = false) {
  const services = []
  t.after(() => Promise.all(services.map(server => server.close())))
  const teamPostgresUrl = postgres ? (await temporaryCluster(t)).url : undefined
  const inbox = []
  const start = async () => {
    const service = await startService({
      port: 0, filename: ':memory:', teamPostgresUrl, mailKeyHex: '26'.repeat(32),
      sendMail: async (_, message) => { inbox.push(message) },
    })
    services.push(service)
    return service
  }
  const a = await start()
  const b = postgres ? await start() : a
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const admin = client(a)
  const user = client(b)
  const { call } = client(a)
  const login = 'dev@example.org'
  const pass = 'test-login-password'
  await admin.register('admin')
  const invitation = await admin.call('admin/invites', { project: 1, role: '开发工程师' })
  const id = await user.register(login, invitation.code)
  const send = (to = email, server = a) => call('auth/login-code', { email: to }, 202, server)
  const verify = (code, status = 401, server = b) => call('auth/email-login', { email, code }, status, server)
  const latest = async () => {
    for (let i = 0; i < 100 && !inbox.length; i++) await wait(10)
    assert.equal(inbox.length, 1)
    const message = inbox.pop()
    assert.equal(message.to, email)
    assert.match(message.subject, /登录验证码/)
    assert.match(message.text, /5 分钟/)
    return message.text.match(/\b\d{6}\b/)[0]
  }
  assert.equal((await call('auth/status')).emailLogin, false)
  await call('auth/login-code', { email }, 503)
  await admin.call('admin/mail', { ...config, password, enabled: true })
  assert.equal((await call('auth/status')).emailLogin, true)
  await call('auth/login-code', { email: 'bad' }, 400)
  await send(login)
  assert.equal(inbox.length, 0)
  await user.call('mail/code', { email })
  const binding = inbox.pop().text.match(/\d{6}/)[0]
  await user.call('mail', { ...preferences, code: binding })
  await send()
  await verify(binding)
  assert.equal(inbox.length, 0)
  const enable = { ...preferences, assigned: false, mentioned: false, status: false, emailLogin: true }
  await user.call('mail', enable, 400)
  await user.call('mail', { ...enable, password: 'wrong' }, 400)
  await user.call('mail', { ...enable, password: pass })
  assert.equal((await user.call('mail')).emailLogin, true)
  await admin.call('mail/code', { email })
  await admin.call('mail', { ...enable, password: pass, code: inbox.pop().text.match(/\d{6}/)[0] }, 409)
  assert.equal((await admin.call('mail')).email, '')

  const unknown = await send('unknown@example.org')
  assert.deepEqual(await send('  OWNER@EXAMPLE.TEST '), unknown)
  assert.deepEqual(await send(email, b), unknown)
  const first = await latest()
  for (const value of ['12345', '1234567', '１２３４５６', 'A23456', 123456]) await verify(value, 400)
  const wrong = first === '000000' ? '111111' : '000000'
  for (let i = 0; i < 5; i++) await verify(wrong, 401, i % 2 ? a : b)
  await verify(first)
  now += 60000
  await send()
  const expired = await latest()
  now += 300000
  await verify(expired)
  await send()
  const replaced = await latest()
  now += 60000
  await send(email, b)
  const current = await latest()
  if (replaced !== current) await verify(replaced)
  await user.call('mail', { ...preferences, mentioned: false })
  const responses = await Promise.all([a, b].map(server => fetch(server.url + '/team/api/auth/email-login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, code: current }),
  })))
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 401])
  const success = responses.find(r => r.ok)
  assert.match(success.headers.get('set-cookie'), /HttpOnly/)
  assert.equal((await success.json()).member, id)
  await verify(current)
  const history = await user.call('auth/login-history?actor=' + id)
  assert.ok(history.rows.some(row => row.method === 'email' && row.result === 'success'))
  assert.ok(history.rows.some(row => row.method === 'email' && row.result === 'failed'))
  for (const value of [history, await user.call('workspace'), await admin.call('admin/users')])
    assert.doesNotMatch(JSON.stringify(value), /owner@example\.test|loginCode|loginEmail/)

  now += 60000
  await send()
  const stopped = await latest()
  await admin.call('admin/user-status', { id, disabled: true })
  now += 60000
  await send()
  await verify(stopped)
  assert.equal(inbox.length, 0)
  await admin.call('admin/user-status', { id, disabled: false })
  await verify(stopped)
  await send()
  const changed = await latest()
  await user.call('auth/login', { login, password: pass })
  await user.call('auth/password', { oldPassword: pass, password: 'a-new-test-password' })
  await verify(changed)
  now += 60000
  await send()
  const unlinked = await latest()
  await user.call('mail', { ...preferences, email: '' })
  await verify(unlinked)
  await send()
  assert.equal(inbox.length, 0)
}

test('SQLite: only opted-in verified email can issue a short-lived single-use login code', emailLogin)
test('PostgreSQL: email login cooldown, attempts and consumption span instances', isolated, t => emailLogin(t, true))

test('owner invitations are not mail subscriptions; only verified, opted-in assignments notify', async (t) => {
  const inbox = []
  const server = await startService({
    port: 0, filename: ':memory:', mailKeyHex: '14'.repeat(32),
    sendMail: async (_, message) => { inbox.push(message) },
  })
  t.after(() => server.close())
  const admin = client(server)
  const guest = client(server)
  await guest.call('mail/availability', undefined, 401)
  const self = await admin.register('admin')
  assert.deepEqual(await admin.call('mail/availability'), { available: false })
  const invite = { project: 1, role: '开发工程师', name: '小宇', login: 'login@example.test' }
  const { code } = await admin.call('admin/invites', invite)
  assert.equal((await admin.call('workspace')).members.length, 1)
  const { member: owner } = await guest.call('auth/register', { code, password: 'test-login-password' })
  await guest.call('admin/invites', invite, 403)
  assert.deepEqual((await admin.call('workspace')).members.find((m) => m.id === owner).projects, [1])
  const create = async () => (await admin.call('changes', {
    kind: 'create', project: 1, fields: { title: '受限缺陷', owner },
  })).result
  await create()
  await admin.call('admin/mail', { ...config, password, enabled: true })
  assert.deepEqual(await guest.call('mail/availability'), { available: true })
  await create()
  await guest.call('mail/code', { email })
  assert.equal(inbox.length, 1)
  const token = inbox.pop().text.match(/\d{6}/)[0]
  await guest.call('mail', { ...preferences, assigned: false, code: token })
  await create()
  await tick()
  assert.deepEqual(inbox, [])
  await guest.call('mail', preferences)
  assert.deepEqual(await admin.call('mail/availability'), { available: true })
  const id = await create()
  const reminder = {
    to: email, subject: 'SibTrack · SIB-' + id + ' 已指派给你',
    text: 'SIB-' + id + ' 已指派给你\n\n查看缺陷：' + config.origin + '/team#' + id,
  }
  await tick()
  assert.deepEqual(inbox, [reminder])
  const edit = (rev, owner) => admin.call('changes', {
    kind: 'edit', targets: [{ id, rev }], fields: { owner },
  })
  await edit(1, owner)
  await edit(1, self)
  await tick()
  assert.deepEqual(inbox, [reminder])
  await edit(2, owner)
  await tick()
  assert.deepEqual(inbox, [reminder, reminder])
  await admin.call('admin/mail', { ...config, revision: 1, enabled: false })
  assert.deepEqual(await guest.call('mail/availability'), { available: false })
  await create()
  await tick()
  assert.equal(inbox.length, 2)
})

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
