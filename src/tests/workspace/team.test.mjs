import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { sqliteLogs } from '../../api/logs/storage.mjs'
import { startService } from '../../api/service.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'
import { avatarPng } from '../fixtures/attachment-png.mjs'

async function fixture(t) {
  const service = await startService({ filename: ':memory:', port: 0 })
  t.after(() => service.close())
  return clients(service)
}

function clients(service) {
  return function client(prefix = '/team/api') {
    let cookie = ''
    return async function call(path, body, status = 200) {
      const file = Buffer.isBuffer(body)
      const response = await fetch(service.url + prefix + '/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie,
          'content-type': file ? 'application/octet-stream' : 'application/json',
          'X-Sib-Filename': 'example.log',
        },
        body: file ? body : JSON.stringify(body),
      })
      if (status === null) return response
      const data = await response.text()
      assert.equal(response.status, status, path + ' : ' + data.slice(0, 120))
      const set = response.headers.get('set-cookie')
      if (set) cookie = set.split(';')[0]
      return response.headers.get('content-type')?.includes('application/json') ? JSON.parse(data) : data
    }
  }
}

const password = 'test-only-password-42'
const owner = { login: 'owner', name: '周燕', password, project: '支付平台' }

async function verifyLogs(options) {
  const service = await startService({ ...options, port: 0, mailKeyHex: 'invalid' })
  const client = clients(service)
  const admin = client(), dev = client()
  const audit = 'admin/logs?stream=business'
  const runtime = 'admin/logs?stream=operations'
  try {
    await client()(audit, undefined, 401)
    const { member: actor } = await admin('auth/register', owner)
    const { code } = await admin('admin/invites', { project: 1, role: '开发工程师' })
    const { member } = await dev('auth/register', { login: 'dev', name: '方杰', password, code })
    await dev('auth/invite', { code }, 403)
    await dev(runtime, undefined, 403)
    await dev(audit, undefined, 403)
    await admin('admin/logs?stream=invalid', undefined, 400)
    await admin(audit + '&actor=123&actor=100001', undefined, 400)
    await admin(audit + '&since=2&until=1', undefined, 400)
    await admin(runtime + '&until=invalid', undefined, 400)
    await admin(audit + '&batch=1', undefined, 400)
    await dev(audit + '&batch=1&anchor=1', undefined, 403)
    const { result: id } = await dev('changes', { kind: 'create', project: 1, fields: { title: 'private-text' } })
    await dev('changes', { kind: 'comment', targets: [{ id }], text: 'private-message' })
    await dev('changes', { kind: 'project', name: 'denied' }, 403)
    await dev('changes', { actor, login: 'forged', kind: 'project', name: 'forged' }, 409)
    await dev('auth/logout', {})
    const records = await admin(audit)
    assert.equal(records.total, 8)
    assert.equal(records.rows[0].message, '退出登录')
    assert.equal(records.rows[0].actor, member)
    assert.equal(records.rows.at(-1).actor, actor)
    assert.equal(records.rows.at(-1).name, owner.name)
    assert.equal((await admin(audit + '&q=' + encodeURIComponent('方杰'))).total, 6)
    assert.equal((await admin(audit + '&q=%25')).total, 0)
    const issues = await admin(audit + '&actor=' + member + '&q=sib-' + id)
    assert.deepEqual(issues.rows.map(r => r.message), ['发表评论', '新建缺陷'])
    const failed = await admin(audit + '&level=failed')
    assert.deepEqual(failed.rows.map(r => [r.actor, r.status]), [[member, 409], [member, 403]])
    const trace = await admin(runtime + '&q=' + failed.rows[1].request)
    assert.equal(trace.rows[0].status, 403)
    const ops = await admin(runtime)
    assert.ok(ops.rows.some(r => r.source === 'console.warn' && r.message.includes('SIB_MAIL_KEY')))
    const http = ops.rows.filter(row => row.source === 'HTTP')
    assert.deepEqual((await admin(runtime + '&q=127.0.0.1')).rows, http)
    const byLogin = await admin(runtime + '&q=DEV')
    assert.deepEqual(byLogin.rows, (await admin(runtime + '&actor=' + member)).rows)
    assert.ok(byLogin.rows.some(row => row.status === 409))
    assert.ok(byLogin.rows.some(row => row.route === 'POST /api/auth/invite' && row.status === 403))
    assert.ok(byLogin.rows.every(row => row.actor === member && row.name === '方杰' && row.login === 'dev'))
    assert.ok(http.some(row => row.status === 401 && row.login === null && row.actor === null))
    assert.ok(http.some(row => row.target === '创建邀请' && row.actor === actor && row.login === owner.login))
    assert.ok(ops.rows.filter(row => !row.request).every(row => row.ip === null && row.login === null && row.actor === null))
    for (const [path, { rows, anchor }] of [[audit, records], [runtime, ops]]) {
      const time = rows[1].time
      const range = path + '&anchor=' + anchor + '&since=' + time + '&until=' + time
      assert.deepEqual((await admin(range)).rows, rows.filter(row => row.time === time))
      assert.deepEqual((await admin(range + '&batch=1')).rows, rows.filter(row => row.time === time))
      assert.equal((await admin(path + '&until=' + (rows.at(-1).time - 1))).total, 0)
    }
    for (const secret of [password, code, 'private-text', 'private-message', 'forged', 'denied']) {
      assert.ok(!JSON.stringify([records, ops]).includes(secret))
    }
    for (let i = 0; i < 19; i++) await admin('changes', { kind: 'seen' })
    const first = await admin(audit)
    await admin('changes', { kind: 'seen' })
    const second = await admin(audit + '&page=2&anchor=' + first.anchor)
    assert.equal(first.total, second.total)
    assert.deepEqual(second.rows.map(r => r.id), records.rows.slice(-2).map(r => r.id))
    const batch = audit + '&batch=1&anchor=' + first.anchor
    assert.deepEqual((await admin(batch)).rows, [...first.rows, ...second.rows])
    assert.deepEqual((await admin(batch + '&level=failed')).rows, failed.rows)
  } finally {
    await service.close()
  }
  const restarted = await startService({ ...options, port: 0 })
  try {
    const login = clients(restarted)()
    await login('auth/login', { login: owner.login, password })
    assert.equal((await login(audit)).total, 29)
    assert.ok((await login(runtime)).rows.some(row => row.message.includes('正在关闭')))
    assert.ok((await login(runtime + '&q=dev')).rows.some(row => row.ip === '127.0.0.1' && row.name === '方杰'))
  } finally {
    await restarted.close()
  }
}

test('SQLite: admin-only system logs survive restart, filter, link failures and stabilize pagination', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-logs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await verifyLogs({ filename: join(dir, 'team.sqlite') })
})

test('PostgreSQL: system logs use the same access, persistence and paging rules', isolated, async t => {
  const { url } = await temporaryCluster(t)
  await verifyLogs({ teamPostgresUrl: url })
})

test('operation logs preserve legacy rows without inferring an account or IP', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  sqliteLogs(db).append({ stream: 'operations', time: Date.now(), source: 'HTTP', message: 'legacy', level: 'warn' })
  db.exec('ALTER TABLE system_logs DROP COLUMN ip; ALTER TABLE system_logs DROP COLUMN login')
  const { rows: [row] } = await sqliteLogs(db).list({ stream: 'operations' })
  assert.deepEqual([row.message, row.ip, row.login], ['legacy', null, null])
})

test('operation logs use the connection address unless a fixed proxy chain is trusted', async t => {
  for (const [proxyHops, expected] of [[0, '127.0.0.1'], [1, '192.0.2.5'], [2, '2001:db8::1']]) {
    const service = await startService({ filename: ':memory:', port: 0, proxyHops })
    t.after(() => service.close())
    const admin = clients(service)()
    const { member } = await admin('auth/register', owner)
    const response = await fetch(service.url + '/team/api/admin/logs', {
      headers: { 'X-Sib-Actor': String(member), 'X-Forwarded-For': 'spoofed, 2001:db8::1, ::ffff:192.0.2.5' },
    })
    assert.equal(response.status, 401)
    const { rows: [row] } = await admin('admin/logs?stream=operations&source=HTTP')
    assert.deepEqual([row.ip, row.actor, row.name, row.login], [expected, null, null, null])
  }
})

test('incomplete or invalid forwarding chains cannot supply an IP for the audit log', async t => {
  const service = await startService({ filename: ':memory:', port: 0, proxyHops: 2 })
  t.after(() => service.close())
  const admin = clients(service)()
  await admin('auth/register', owner)
  for (const chain of [
    '192.0.2.5', '192.0.2.5, unknown', '192.0.2.5:65536, 172.19.0.1', 'not-an-ip, 172.19.0.1',
  ]) {
    const response = await fetch(service.url + '/team/api/admin/logs', {
      headers: { 'X-Forwarded-For': chain, 'X-Real-IP': '192.0.2.5' },
    })
    assert.equal(response.status, 401)
  }
  const { rows } = await admin('admin/logs?stream=operations&source=HTTP')
  assert.equal(rows.length, 4)
  assert.ok(rows.every(row => row.ip === '127.0.0.1'))
})

test('console capture redacts credentials, preserves request IDs and isolates concurrent services', async t => {
  const issueNotifications = {
    enqueue() {
      console.log('notify password=hidden-password')
      console.debug('queue', { apiKey: 'hidden-api-key' })
      console.error('delivery https://example.test/hidden-path', 'Bearer hidden-token')
    },
    close() {},
  }
  const a = await startService({ filename: ':memory:', port: 0, issueNotifications })
  t.after(() => a.close())
  const b = await startService({ filename: ':memory:', port: 0, feishuBots: 'invalid' })
  t.after(() => b.close())
  const first = clients(a)(), second = clients(b)()
  await first('auth/register', owner)
  await second('auth/register', owner)
  await first('changes', { kind: 'create', project: 1, fields: { title: 'notify' } })
  const { rows: [change] } = await first('admin/logs?stream=business')
  const path = 'admin/logs?stream=operations'
  const logs = await first(path + '&q=' + change.request)
  assert.deepEqual(logs.rows.map(row => row.source), ['console.error', 'console.debug', 'console.log'])
  assert.ok(logs.rows.every(row => row.ip === '127.0.0.1' && row.actor === change.actor &&
    row.name === owner.name && row.login === owner.login))
  assert.doesNotMatch(JSON.stringify(logs), /hidden-/)
  assert.equal((await first(path + '&source=console.warn')).total, 0)
  const separate = await second(path)
  assert.match(JSON.stringify(separate), /SIB_FEISHU_BOTS/)
  assert.doesNotMatch(JSON.stringify(separate), /notify|queue|delivery/)
})

test('an administrator can initialize the team before creating the first project', async (t) => {
  const client = await fixture(t)
  const admin = client()
  for (const project of [1, '长'.repeat(19)]) {
    await admin('auth/register', { ...owner, project }, 400)
  }
  const { member } = await admin('auth/register', { login: owner.login, name: owner.name, password })
  assert.equal((await admin('auth/status')).initialized, true)
  const empty = await admin('sync')
  assert.equal(empty.actor, member)
  assert.deepEqual(empty.projects, [])
  await client()('auth/register', { ...owner, login: 'other', name: '其他人' }, 403)
  await admin('admin/invites', { project: 1, role: '开发工程师' }, 400)
  await admin('changes', { kind: 'project', name: '   ' }, 400)
  const { result } = await admin('changes', { kind: 'project', name: owner.project })
  assert.equal(result, 1)
  assert.deepEqual((await admin('sync?cursor=' + empty.cursor)).projects, [{ id: 1, name: owner.project }])
})

test('only the team file is used, even with the old opt-out and an existing unsuffixed file', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-team-'))
  const filename = join(dir, 'sib.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(filename, 'untouched')
  const service = await startService({ filename, port: 0, teamOnly: false })
  try {
    assert.equal(existsSync(filename + '.team'), true)
    const health = await (await fetch(service.url + '/api/health')).json()
    assert.equal(health.teamOnly, true)
    for (const prefix of ['/api/', '/team/api/']) {
      for (const path of ['workspace', 'sync', 'events', 'issues/1/attachments?actor=1']) {
        const res = await fetch(service.url + prefix + path, { headers: { 'X-Sib-Actor': '1' } })
        assert.equal(res.status, 401, prefix + path)
      }
    }
    const status = await (await fetch(service.url + '/team/api/auth/status')).json()
    assert.equal(status.initialized, false)
  } finally {
    await service.close()
  }
  assert.equal(readFileSync(filename, 'utf8'), 'untouched')
})

test('team credentials, isolated projects, attachment access, assignment and revocation', async (t) => {
  const client = await fixture(t)
  const admin = client(),
    dev = client(),
    guest = client(),
    legacy = client('/api')
  await guest('workspace', undefined, 401)
  await guest('events', undefined, 401)
  await admin('auth/register', owner)
  const account = (await admin('workspace')).actor
  assert.ok(account)
  await admin('changes', { kind: 'project', name: '未公开项目' })
  const { result: id } = await admin('changes', {
    kind: 'create',
    project: 2,
    fields: { title: '未公开数据' },
  })
  const { result: visible } = await admin('changes', {
    kind: 'create',
    project: 1,
    fields: { title: '可协作数据' },
  })
  const { code } = await admin('admin/invites', { project: 1, role: '开发工程师' })
  const invite = { login: 'dev', name: '方杰', password, code }
  const { member } = await dev('auth/register', invite)
  await guest('auth/register', { ...invite, login: 'dev2', name: '方圆' }, 403)
  await guest('auth/login', { login: 'dev', password: 'incorrect' }, 401)
  const snapshot = await dev('workspace')
  assert.deepEqual(snapshot.projects, [{ id: 1, name: '支付平台' }])
  assert.deepEqual(
    snapshot.issues.map((i) => i.id),
    [visible],
  )
  await legacy('workspace', undefined, 401)
  await legacy('changes', { actor: member, kind: 'create', project: 1, fields: { title: '隔离' } }, 401)
  await admin('changes', { kind: 'member', name: '测试', role: '开发工程师' }, 403)
  await dev('changes', { actor: account, kind: 'project', name: '另一个' }, 409)
  await dev('admin/member', { id: member, role: '测试工程师', projects: [2] }, 403)
  await dev('changes', { kind: 'member', name: '测试', role: '开发工程师' }, 403)
  await dev(
    'changes',
    {
      kind: 'edit',
      fields: { priority: 0 },
      targets: [
        { id: visible, rev: 1 },
        { id, rev: 1 },
      ],
    },
    404,
  )
  assert.equal((await dev('workspace')).issues[0].rev, 1)
  await dev('changes', { kind: 'create', project: 2, fields: { title: '禁止新建' } }, 403)
  await admin('changes', { kind: 'edit', fields: { owner: member }, targets: [{ id, rev: 1 }] }, 400)
  await admin('issues/' + id + '/attachments', Buffer.from('service log'), 201)
  await dev('issues/' + id + '/attachments', undefined, 404)
  await dev('issues/' + id + '/attachments/1', undefined, 404)
  await dev('issues/' + id + '/attachments', Buffer.from('service log'), 404)
  await admin('admin/member', { id: member, role: '测试工程师', projects: [1, 2] })
  assert.equal(await dev('issues/' + id + '/attachments/1'), 'service log')
  await dev('changes', { kind: 'edit', targets: [{ id, rev: 1 }], fields: { state: 1 } })
  const issue = (await dev('workspace')).issues.find((i) => i.id === id)
  assert.equal(issue.history.at(-1).fromState, 0)
  assert.equal(issue.history.at(-1).toState, 1)
  assert.equal(issue.owner, member)
  await admin('admin/member', { id: member, role: '开发工程师', projects: [1] }, 409)
  await admin('changes', { kind: 'edit', targets: [{ id, rev: 2 }], fields: { owner: account } })
  await admin('admin/member', { id: member, role: '开发工程师', projects: [] })
  await dev('workspace', undefined, 401)
  await dev('auth/login', { login: 'dev', password })
  assert.deepEqual((await dev('workspace')).issues, [])
  await dev('changes', { kind: 'project', name: '无权限项目' }, 403)
  await admin('auth/logout', {})
  await admin('workspace', undefined, 401)
})

async function scopedShares(client) {
  const admin = client(), viewer = client(), guest = client()
  const role = '观察员'
  await admin('auth/register', owner)
  await admin('changes', { kind: 'project', name: '数据中心' })
  await admin('changes', { kind: 'project', name: '其他项目' })
  for (const scope of [{}, { project: null }, { scope: 'workspace', project: 1 }, { scope: 'all' }])
    await admin('admin/invites', { ...scope, role }, 400)
  const share = (options) => admin('admin/invites', { role, ...options })
  const initial = await share({ project: 1 })
  const { member: actor } = await viewer('auth/register', { code: initial.code, name: '小李', login: 'lee', password })
  const projects = async () => (await viewer('workspace')).projects.map((p) => p.id)
  const invite = await share({ project: 2 })
  const { code } = invite
  assert.deepEqual(await guest('auth/invite', { code }), { role, project: 2, name: '数据中心', expires: invite.expires })
  await guest('auth/accept', { code, actor }, 401)
  await viewer('auth/accept', { code, actor: actor + 1 }, 409)
  const existing = await admin('auth/invite', { code })
  assert.equal(existing.account.authorized, true)
  await admin('auth/accept', { code, actor: existing.account.id }, 409)
  await viewer('admin/invites', { scope: 'workspace', role }, 403)
  const wrong = await share({ role: '开发工程师', scope: 'workspace' })
  await viewer('auth/accept', { code: wrong.code, actor }, 409)
  assert.equal((await admin('admin/invites')).length, 2)
  assert.deepEqual(await projects(), [1])
  await admin('admin/revoke', { id: wrong.id })
  await guest('auth/invite', { code: wrong.code }, 403)
  const concurrent = await Promise.all([1, 2].map(() => viewer('auth/accept', { actor, code }, null)))
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 403])
  await guest('auth/register', { name: '他人', login: 'other', password, code }, 403)
  assert.deepEqual(await projects(), [1, 2])
  const { cursor } = await viewer('sync')
  const all = await share({ scope: 'workspace' })
  assert.equal((await viewer('auth/invite', { code: all.code })).project, null)
  assert.deepEqual(await viewer('auth/accept', { actor, code: all.code }), { project: null })
  assert.equal((await viewer('sync?cursor=' + cursor)).type, 'reset')
  await admin('changes', { kind: 'project', name: '新项目' })
  assert.deepEqual(await projects(), [1, 2, 3, 4])
  await viewer('changes', { kind: 'create', project: 4, fields: { title: '无权写入' } }, 403)
  await viewer('changes', { kind: 'project', name: '无权管理' }, 403)
  const base = { role, projects: [] }
  const limit = { id: actor, role, projects: [1] }
  await admin('admin/member', { ...limit, base }, 409)
  await admin('admin/member', { ...limit, base: { ...base, workspace: true } })
  assert.deepEqual(await projects(), [1])
  const fresh = await share({ scope: 'workspace' })
  const { member: dev } = await guest('auth/register', { name: '新人', login: 'new', password, code: fresh.code })
  assert.equal((await guest('workspace')).projects.length, 4)
  await admin('admin/member', { id: dev, role, projects: [] })
  await guest('workspace', undefined, 401)
  assert.deepEqual(await admin('admin/invites'), [])
}

test('SQLite: scoped shares grant access only on acceptance and preserve the existing role', async (t) => {
  await scopedShares(await fixture(t))
})

test('PostgreSQL: scoped shares follow the same HTTP and concurrency rules', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const service = await startService({ teamPostgresUrl: url, port: 0 })
  try {
    await scopedShares(clients(service))
  } finally {
    await service.close()
  }
})

async function presetInvites(client) {
  const admin = client(), guest = client(), peer = client()
  const role = '观察员'
  await admin('auth/register', owner)
  const create = (fields, status) => admin('admin/invites', { role, project: 1, ...fields }, status)
  for (const invalid of [{ name: 3 }, { name: '长'.repeat(19) }, { login: 'aa' }, { login: 'bad login' }, { login: [] }])
    await create(invalid, 400)
  await create({ name: owner.name }, 409)
  await create({ login: ' OWNER ' }, 409)
  const { code: ordinary } = await create({ name: ' ', login: ' ' })
  const preset = { name: '林晓', login: 'lin@example.com' }
  const { id, code, expires } = await create({ name: ' 林晓 ', login: ' Lin@Example.COM ' })
  assert.deepEqual(await guest('auth/invite', { code }), { project: 1, name: owner.project, role, expires, preset })
  assert.deepEqual((await admin('admin/invites')).find((i) => i.id === id), { id, project: 1, role, expires, preset })
  assert.ok(!JSON.stringify(await admin('sync')).includes(preset.login))
  await create({ name: preset.name }, 409)
  await admin('admin/invites', { scope: 'workspace', role, login: preset.login }, 409)
  for (const fields of [{ name: '另一位' }, { login: 'another' }]) {
    await guest('auth/register', { code, password, ...preset, ...fields }, 409)
    await guest('auth/register', { code: ordinary, password, ...preset, ...fields }, 409)
  }
  const { member: actor } = await peer('auth/register', { code: ordinary, password, name: '陈卓', login: 'chen' })
  const partial = await admin('admin/invites', { scope: 'workspace', role, login: 'third' })
  await peer('auth/accept', { actor, code: partial.code }, 409)
  await peer('admin/invites', undefined, 403)
  await admin('admin/revoke', { id: partial.id })
  const replacement = await create({ login: 'third' })
  assert.deepEqual((await guest('auth/invite', { code: replacement.code })).preset, { login: 'third' })
  await guest('auth/register', { code: replacement.code, password }, 400)
  await client()('auth/register', { code: replacement.code, password, name: '许然' })
  await guest('auth/register', { code, password })
  await guest('auth/invite', { code }, 403)
  assert.equal((await guest('workspace')).members.find((m) => m.name === preset.name).role, role)
  assert.ok((await admin('admin/users')).some((a) => a.login === preset.login))
  await create({ name: preset.name }, 409)
  const race = await Promise.all([1, 2].map(() => create({ name: '夏天' }, null)))
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])
}

test('SQLite: invite presets reserve new identities and cannot be overridden', async (t) => {
  await presetInvites(await fixture(t))
})

test('PostgreSQL: invite presets reserve new identities and cannot be overridden', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const service = await startService({ teamPostgresUrl: url, port: 0 })
  try {
    await presetInvites(clients(service))
  } finally {
    await service.close()
  }
})

async function addProjectMembers(client) {
  const admin = client(), dev = client(), reader = client()
  const { member: actor } = await admin('auth/register', owner)
  const role = '开发工程师'
  const { code } = await admin('admin/invites', { project: 1, role })
  const { member: id } = await dev('auth/register', { login: 'dev', name: '方杰', password, code })
  const invite = await admin('admin/invites', { project: 1, role: '观察员' })
  const { member: other } = await reader('auth/register', { login: 'reader', name: '田青', password, code: invite.code })
  await admin('changes', { kind: 'project', name: '新项目' })
  const limits = { readOnly: { 1: 'tests' }, issueRules: { 1: { edit: 'reported' } } }
  await admin('admin/member', { id, projects: [1], role, ...limits })
  await admin('admin/member', { id: other, role: '观察员', projects: [] })
  const path = 'admin/project-members'
  const batch = { actor, project: 2, ids: [id, other] }
  await dev(path, { ...batch, actor: id }, 403)
  await admin(path, { ...batch, actor: id }, 409)
  await admin(path, { ...batch, project: null }, 400)
  await admin(path, { ...batch, project: 909 }, 404)
  for (const ids of [[], [id, id], [String(id)]]) await admin(path, { ...batch, ids }, 400)
  for (const ids of [[id, actor], [id, 999999]]) await admin(path, { ...batch, ids }, 409)
  await admin('admin/user-status', { actor, id: other, disabled: true })
  await admin(path, batch, 409)
  const before = await dev('sync')
  assert.deepEqual(before.projects.map((p) => p.id), [1])
  assert.ok(!before.members.some(m => m.login === 'reader'))
  await admin('admin/user-status', { actor, id: other, disabled: false })
  const responses = await Promise.all([admin(path, batch, null), admin(path, batch, null)])
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
  const after = await dev('sync?cursor=' + before.cursor)
  assert.deepEqual(after.projects.map((p) => p.id), [1, 2])
  const actorGrants = after.members.find((m) => m.id === id)
  assert.deepEqual(actorGrants, { ...before.members.find((m) => m.id === id), projects: [1, 2], ...limits })
  const added = after.members.find((m) => m.id === other)
  assert.equal(added.login, 'reader')
  assert.equal(added.role, '观察员')
  assert.deepEqual(added.projects, [2])
  assert.deepEqual(await admin('admin/invites'), [])
}

test('SQLite: directly adding project members is atomic and preserves existing grants', async (t) => {
  await addProjectMembers(await fixture(t))
})

test('PostgreSQL: directly adding project members is atomic and preserves existing grants', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const service = await startService({ teamPostgresUrl: url, port: 0 })
  t.after(() => service.close())
  await addProjectMembers(clients(service))
})

async function departments(client) {
  const admin = client(), dev = client()
  const { member: actor } = await admin('auth/register', owner)
  const { code } = await admin('admin/invites', { project: 1, role: '开发工程师' })
  const { member: id } = await dev('auth/register', { login: 'dev', name: '林晓', password, code })
  const path = 'admin/departments'
  const change = (input, status = 200) => admin(path, { actor, ...input }, status)
  const create = { action: 'create', rev: 0, name: '研发中心', managerId: actor }
  await client()(path, undefined, 401)
  await dev(path, undefined, 403)
  await dev(path, { ...create, actor: id }, 403)
  await change({ ...create, actor: id }, 409)
  await change({ ...create, name: '   ' }, 400)
  await change({ ...create, name: 'a'.repeat(41) }, 400)
  await change({ ...create, managerId: 99 }, 400)
  const fields = { department: '研发中心', position: '开发', email: 'work@example.org', phone: '', bio: '个人简介' }
  await dev('auth/profile', { actor: id, id, rev: 0, fields })
  const root = await change(create)
  assert.equal(root.accounts[1].department, fields.department)
  assert.ok(!JSON.stringify(root).includes(fields.email))
  await change({ ...create, name: '新部门' }, 409)
  await change({ ...create, rev: root.rev }, 409)
  const child = await change({ action: 'create', name: '移动端组', parentId: root.id, rev: root.rev })
  const update = { action: 'update', rev: child.rev, id: root.id, name: '产品研发部' }
  await change({ ...update, parentId: root.id }, 400)
  await change({ ...update, parentId: child.id }, 400)
  await change({ ...update, parentId: 999 }, 400)
  const renamed = await change(update)
  const mine = 'auth/profile?id=' + id
  const { profile } = await dev(mine)
  assert.deepEqual(profile, { ...fields, rev: 2, updated: profile.updated, department: update.name })
  await dev('auth/profile', { actor: id, id, rev: 1, fields }, 409)
  const assign = { action: 'assign', rev: renamed.rev, id: child.id }
  await change({ ...assign, members: [{ id: actor, rev: 0 }, { id, rev: 1 }] }, 409)
  assert.equal((await admin('auth/profile?id=' + actor)).profile, null)
  const moved = await change({ ...assign, members: [{ id: actor, rev: 0 }, { id, rev: 2 }] })
  assert.deepEqual(moved.accounts.map(a => a.department), ['移动端组', '移动端组'])
  assert.equal((await dev(mine)).profile.email, fields.email)
  assert.deepEqual((await admin(path)).items, moved.items)
  for (const result of [await dev('sync'), await admin('workspace'), await admin('admin/logs?stream=business')]) {
    assert.ok(!JSON.stringify(result).includes('移动端组'))
  }
  await change({ action: 'delete', rev: moved.rev, id: root.id }, 409)
  await change({ action: 'delete', rev: moved.rev, id: child.id }, 409)
  const cleared = await change({ action: 'assign', rev: moved.rev, id: 0,
    members: moved.accounts.map(({ id, rev }) => ({ id, rev })) })
  assert.equal((await dev(mine)).profile.department, '')
  const remaining = await change({ action: 'delete', rev: cleared.rev, id: child.id })
  assert.equal(remaining.items.length, 1)
  await change({ action: 'delete', rev: remaining.rev, id: root.id })
  assert.deepEqual((await admin(path)).items, [])
}

test('SQLite: department hierarchy and atomic private profile updates', async t => {
  await departments(await fixture(t))
})

test('PostgreSQL: department hierarchy and atomic private profile updates', isolated, async t => {
  const { url } = await temporaryCluster(t)
  const service = await startService({ teamPostgresUrl: url, port: 0 })
  try {
    await departments(clients(service))
  } finally {
    await service.close()
  }
})

async function userProfiles(client) {
  const admin = client(), dev = client()
  const { member: actor } = await admin('auth/register', owner)
  const { code } = await admin('admin/invites', { project: 1, role: '开发工程师' })
  const { member: id } = await dev('auth/register', { login: 'dev', name: '林晓', password, code })
  const path = 'auth/profile'
  const mine = path + '?id=' + id
  const fields = { department: ' 产品研发 ', position: '前端开发', email: 'work@example.org', phone: '+86 010-12345678', bio: '客户端\n工作台' }
  const payload = { id, actor: id, rev: 0, fields }
  await client()(mine, undefined, 401)
  await dev(path + '?id=' + actor, undefined, 403)
  await dev(path, { ...payload, id: actor }, 403)
  await dev(path, { ...payload, actor }, 409)
  for (const invalid of [{ email: 'not-an-email' }, { phone: 'abc' }, { position: 'x\ny' }, { role: '管理员' },
    { bio: 'a'.repeat(201) }, { department: null }]) {
    await dev(path, { ...payload, fields: { ...fields, ...invalid } }, 400)
  }
  assert.deepEqual(await dev(mine), { login: 'dev', profile: null })
  const profile = await dev(path, payload)
  assert.equal(profile.rev, 1)
  assert.equal(profile.department, '产品研发')
  assert.deepEqual(await admin(mine), { login: 'dev', profile })
  assert.equal((await admin(path, { ...payload, actor }, 409)).code, 'PROFILE_CHANGED')
  const next = await admin(path, { ...payload, actor, rev: 1, fields: { ...fields, phone: '', bio: '协作' } })
  assert.equal(next.rev, 2)
  assert.equal(next.phone, '')
  assert.deepEqual((await dev(mine)).profile, next)
  const upload = { actor: id, id, base: null, png: avatarPng }
  await dev('auth/avatar', { ...upload, id: actor }, 403)
  await dev('auth/avatar', { ...upload, png: 'invalid' }, 400)
  const before = await dev('sync')
  await dev('auth/avatar', upload)
  const delta = await dev('sync?cursor=' + encodeURIComponent(before.cursor))
  const version = delta.members.find((m) => m.id === id).avatar
  assert.ok(version && !JSON.stringify(delta).includes(avatarPng))
  const url = 'avatars/' + id + '/' + version
  const image = await admin(url, undefined, null)
  assert.equal(image.headers.get('content-type'), 'image/png')
  assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), avatarPng)
  await client()(url, undefined, 401)
  const peer = client()
  const invite = await admin('admin/invites', { project: 1, role: '观察员' })
  const { member } = await peer('auth/register', { login: 'viewer', name: '陈良', password, code: invite.code })
  assert.equal((await peer(url, undefined, null)).status, 200)
  await admin('changes', { kind: 'project', name: '独立项目' })
  await admin('admin/member', { id: member, role: '观察员', projects: [2] })
  await peer(url, undefined, 404)
  assert.equal((await admin('auth/avatar', { ...upload, actor }, 409)).code, 'AVATAR_CHANGED')
  await admin('auth/avatar', { ...upload, actor, base: version, png: null })
  await dev(url, undefined, 404)
  assert.equal((await dev('sync')).members.find((m) => m.id === id).avatar, undefined)
  assert.deepEqual((await dev(mine)).profile, next)
  for (const result of [await admin('sync'), await dev('workspace'), await admin('admin/users'),
    await admin('admin/logs?stream=business')]) {
    assert.ok(!JSON.stringify(result).includes(fields.email))
    assert.ok(!JSON.stringify(result).includes(avatarPng))
  }
}

test('SQLite: user profiles are versioned, private to the member and admins, and separate from sync', async (t) => {
  await userProfiles(await fixture(t))
})

test('PostgreSQL: user profiles follow the same privacy and conflict rules', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const service = await startService({ teamPostgresUrl: url, port: 0 })
  try {
    await userProfiles(clients(service))
  } finally {
    await service.close()
  }
})

async function manageUsers(client) {
  const admin = client(), dev = client(), other = client()
  const { member: actor } = await admin('auth/register', owner)
  const { code } = await admin('admin/invites', { project: 1, role: '开发工程师' })
  const credentials = { login: 'user@example.com', password }
  const { member: id } = await dev('auth/register', { ...credentials, name: '田青', code })
  await other('auth/login', credentials)
  const before = (await dev('sync')).members
  assert.deepEqual(before.map(m => m.login), [owner.login, credentials.login])
  assert.ok(before.every(m => !['disabled', 'profile', 'email', 'phone', 'hash', 'salt'].some(key => key in m)))
  const status = { actor, id, disabled: true }
  await dev('admin/users', undefined, 403)
  await dev('admin/user-status', { ...status, actor: id }, 403)
  await admin('admin/user-status', { ...status, id: actor }, 403)
  await admin('admin/user-status', { ...status, disabled: 'false' }, 400)
  await admin('admin/user-status', { ...status, actor: id }, 409)
  await admin('admin/user-status', status)
  await admin('admin/user-status', status, 409)
  assert.deepEqual(await admin('admin/users'), [
    { id: actor, login: owner.login, disabled: false }, { id, login: credentials.login, disabled: true },
  ])
  await dev('sync', undefined, 401)
  await other('sync', undefined, 401)
  await dev('auth/login', { ...credentials, password: 'wrong' }, 401)
  await dev('auth/login', credentials, 403)
  await admin('admin/user-status', { ...status, disabled: false })
  await other('sync', undefined, 401)
  await dev('auth/login', credentials)
  assert.deepEqual((await dev('sync')).members, before)
}

test('SQLite: login suspension protects admins, revokes all sessions and preserves grants', async (t) => {
  await manageUsers(await fixture(t))
})

test('PostgreSQL: login suspension protects admins, revokes all sessions and preserves grants', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const service = await startService({ teamPostgresUrl: url, port: 0 })
  try {
    await manageUsers(clients(service))
  } finally {
    await service.close()
  }
})

test('concurrent permission edits compare the original role and project set inside the write', async (t) => {
  const client = await fixture(t)
  const a = client(),
    b = client(),
    dev = client()
  await a('auth/register', owner)
  await b('auth/login', { login: owner.login, password })
  await a('changes', { kind: 'project', name: '第二个项目' })
  const base = { role: '开发工程师', projects: [1] }
  const { code } = await a('admin/invites', { project: 1, role: base.role })
  const { member: id } = await dev('auth/register', { login: 'dev', name: '方杰', password, code })
  async function access() {
    const { role, projects } = (await a('workspace')).members.find((m) => m.id === id)
    return { role, projects }
  }

  const changes = [
    { role: '测试工程师', projects: [1] },
    { role: base.role, projects: [2] },
  ]
  const results = await Promise.all(
    [a, b].map((send, i) => send('admin/member', { id, base, ...changes[i] }, null)),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const winner = results.findIndex((r) => r.ok)
  const loser = results.findIndex((r) => !r.ok)
  assert.deepEqual(await results[winner].json(), { ok: true })
  const conflict = await results[loser].json()
  assert.match(conflict.message, /成员权限已变更/)
  assert.equal(conflict.code, 'MEMBER_ACCESS_CHANGED')
  const saved = changes[winner]
  assert.deepEqual(await access(), saved)

  // A stale revocation must neither change the winner nor invalidate the member's session.
  const revoke = { id, role: '产品经理', projects: [] }
  await b('admin/member', { ...revoke, base: { ...saved, role: '产品经理' } }, 409)
  await b('admin/member', { ...revoke, base: { ...saved, projects: changes[loser].projects } }, 409)
  for (const invalid of [null, { role: saved.role }, { ...saved, projects: ['1'] }]) {
    await b('admin/member', { ...revoke, base: invalid }, 400)
  }
  assert.deepEqual(await access(), saved)
  await dev('workspace')

  await a('admin/member', { id, role: saved.role, projects: [1, 2] })
  await b('admin/member', { id, base: { role: saved.role, projects: [2, 1, 2] }, ...base })
  assert.deepEqual(await access(), base)
})

test('team-only mode, single administrator setup and revoked invites', async (t) => {
  const client = await fixture(t)
  const a = client(),
    b = client()
  await client('/api')('workspace', undefined, 401)
  const results = await Promise.allSettled([
    a('auth/register', owner),
    b('auth/register', { ...owner, name: '另一个', login: 'second' }),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const admin = results[0].status === 'fulfilled' ? a : b
  const invite = await admin('admin/invites', { project: 1, role: '产品经理' })
  await admin('admin/revoke', { id: invite.id })
  await client()('auth/register', { name: '无效', login: 'invalid', password, code: invite.code }, 403)
  assert.deepEqual(await admin('admin/invites'), [])
})

test('changing a password rotates the current login and invalidates other devices', async (t) => {
  const client = await fixture(t)
  const admin = client(),
    other = client()
  await admin('auth/register', owner)
  await other('auth/login', { login: owner.login, password })
  const updated = password + '-changed'
  await admin('auth/password', { oldPassword: 'wrong', password: updated }, 400)
  await other('workspace')
  await admin('auth/password', { oldPassword: password, password: updated })
  await admin('workspace')
  await other('workspace', undefined, 401)
  await other('auth/login', { login: owner.login, password }, 401)
  await other('auth/login', { login: owner.login, password: updated })
})
