import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startService } from '../../api/service.mjs'
import { canMove, roles } from '../../shared/workspace.mjs'
import {
  accessLevel, assignableRoles, canChange, canCollaborate, canDeleteAttachment, hasAccess,
} from '../../shared/permissions.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'
import { archiveInput } from '../fixtures/verification-plan.mjs'
import { createSyncClient } from '../../web/client/core/workspace-sync.mjs'

test('a paged role reset immediately locks existing drafts, but a grant change clears old data', async (t) => {
  const initial = {
    type: 'reset', actor: 1, members: [{ id: 1, role: '开发工程师', projects: [1, 2] }],
    projects: [{ id: 1 }, { id: 2 }], issues: [{ id: 2, project: 2 }, { id: 1, project: 1 }], cursor: 'a',
  }
  const reduced = {
    ...initial, members: [{ ...initial.members[0], role: '观察员' }], more: true,
    issues: [initial.issues[0]], cursor: 'b',
  }
  const restricted = {
    ...reduced, projects: [{ id: 2 }], members: [{ ...reduced.members[0], projects: [2] }], cursor: 'c',
  }
  const responses = [initial, reduced, null, restricted, null, { type: 'page', issues: [], cursor: 'd' }]
  const published = []
  const sync = createSyncClient({
    async request() {
      const next = responses.shift()
      if (!next) throw Error('interrupted')
      return Response.json(next)
    },
    publish: (data) => published.push(data),
    online() {},
  })
  t.after(sync.close)
  await sync.refresh()
  await sync.refresh()
  assert.equal(published.at(-1).members[0].role, '观察员')
  assert.deepEqual(published.at(-1).issues, initial.issues)
  await sync.refresh()
  assert.equal(published.at(-1), undefined)
  await sync.refresh()
  assert.deepEqual(published.at(-1).issues, restricted.issues)
})

test('legacy roles keep their workflow; read-only reporters and unknown operations cannot write', () => {
  assert.deepEqual(roles.slice(0, 4), ['项目管理员', '开发工程师', '测试工程师', '产品经理'])
  assert.deepEqual(assignableRoles, ['开发工程师', '测试工程师', '产品经理', '观察员'])
  for (const [role, level] of [
    ['项目管理员', '管理'], ['开发工程师', '协作'], ['测试工程师', '验收'],
    ['产品经理', '协作'], ['观察员', '只读'], ['未知角色', '只读'],
  ]) {
    const member = { id: 1, role, projects: [1] }
    const writable = level !== '只读'
    assert.equal(accessLevel(role), level)
    assert.equal(hasAccess(member, 1), true)
    assert.equal(hasAccess(member, 2), level === '管理')
    assert.equal(canCollaborate(member), writable)
    assert.equal(canDeleteAttachment(member, { user: 1 }), writable)
    assert.equal(canDeleteAttachment(member, { user: 2 }), level === '管理')
    for (const kind of ['create', 'edit', 'comment', 'archivePlan']) assert.equal(canChange(member, kind), writable)
    for (const kind of ['project', 'rename']) assert.equal(canChange(member, kind), level === '管理')
    for (const kind of ['futureWrite', 'member', 'constructor', undefined]) assert.equal(canChange(member, kind), false)
    for (const [state, next] of [[0, 1], [1, 2], [2, 1], [3, 0]]) {
      assert.equal(canMove({ state, reporter: 1 }, next, member), writable)
    }
    assert.equal(canMove({ state: 2, reporter: 1 }, 3, member), false)
    assert.equal(canMove({ state: 2, reporter: 1, planVersion: 1 }, 3, member), writable)
    assert.equal(canMove({ state: 2, reporter: 2, planVersion: 1 }, 3, member), ['管理', '验收'].includes(level))
    assert.equal(canMove({ state: 0, reporter: 1 }, 3, member), false)
  }
})

function client(service) {
  let cookie = ''
  return async (path, body, status = 200, method = body ? 'POST' : 'GET') => {
    const upload = Buffer.isBuffer(body)
    const response = await fetch(service.url + '/team/api/' + path, {
      method,
      headers: {
        cookie,
        'content-type': upload ? 'application/octet-stream' : 'application/json',
        'x-sib-filename': 'report.txt',
      },
      body: upload ? body : JSON.stringify(body),
    })
    const data = await response.text()
    assert.equal(response.status, status, method + ' ' + path + ': ' + data.slice(0, 150))
    const set = response.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    return response.headers.get('content-type')?.includes('application/json') ? JSON.parse(data) : data
  }
}

const password = 'test-only-permission-42'
const create = (title, project = 1) => ({ kind: 'create', project, fields: { title } })
const edit = (id, rev, fields) => ({ kind: 'edit', targets: [{ id, rev }], fields })
const files = (id) => 'issues/' + id + '/attachments'

async function exercise(service) {
  const admin = client(service)
  const reporter = client(service)
  const viewer = client(service)
  const { member: owner } = await admin('auth/register', { name: '管理', login: 'admin', password, project: '甲' })
  async function invite(send, login, role) {
    const { code } = await admin('admin/invites', { project: 1, role })
    // Registration cannot override the permissions bound to the invitation.
    return (await send('auth/register', { code, login, name: login, password, role: roles[0] })).member
  }
  const dev = await invite(reporter, 'dev', '开发工程师')
  const observer = await invite(viewer, 'guest', '观察员')
  const readonly = { role: '观察员', projects: [1] }
  const setRole = (role, base) => ({ id: dev, role, projects: [1], base })
  await admin('admin/member', { id: owner, ...readonly }, 403)
  await admin('admin/member', setRole('项目管理员'), 403)
  await admin('admin/invites', { project: 1, role: '项目管理员' }, 400)
  await admin('admin/invites', { project: 1, role: '未定义' }, 400)
  await admin('changes', { kind: 'futureWrite' }, 403)
  await admin('changes', { kind: 'project', name: '乙' })
  const { result: hidden } = await admin('changes', create('受限', 2))
  const secret = await admin(files(hidden), Buffer.from('hidden'), 201)
  const { result: second } = await admin('changes', create('可见'))
  const { result: id } = await reporter('changes', create('旧账号创建'))
  const file = await reporter(files(id), Buffer.from('visible'), 201)
  await reporter('changes', edit(id, 1, { state: 1 }))
  await reporter('changes', edit(id, 2, { state: 2 }))
  const prior = await reporter('sync?limit=1')
  assert.ok(prior.more)
  assert.equal((await reporter(files(id))).attachments[0].canDelete, true)
  const original = { role: '开发工程师', projects: [1] }
  await admin('admin/member', setRole('观察员', original))
  await admin('admin/member', setRole('测试工程师', original), 409)
  const reset = await reporter('sync?cursor=' + prior.cursor)
  assert.equal(reset.type, 'reset')
  assert.equal(reset.members.find((m) => m.id === dev).role, '观察员')
  assert.deepEqual(reset.issues.map((i) => i.id), [id, second])
  assert.equal(reset.issues[0].owner, dev)
  const before = await admin('workspace')
  await admin('changes', edit(second, 1, { owner: observer }), 400)
  for (const [send, member] of [[reporter, dev], [viewer, observer]]) {
    const scoped = await send('workspace')
    assert.deepEqual(scoped.projects.map((p) => p.id), [1])
    assert.deepEqual(scoped.issues, reset.issues)
    assert.equal(scoped.members.find((m) => m.id === member).role, '观察员')
    for (const input of [
      create('不允许'), archiveInput(id, 3), edit(id, 3, { state: 3 }), edit(id, 3, { state: 1 }),
      edit(id, 3, { owner: member }), edit(id, 3, { title: '不允许' }),
      { ...edit(id, 3, { priority: 0 }), targets: [{ id, rev: 3 }, { id: second, rev: 1 }] },
      { kind: 'comment', targets: [{ id }], text: '不允许' },
      { kind: 'project', name: '丙' }, { kind: 'rename', project: 1, name: '丙' },
      { kind: 'futureWrite' },
    ]) await send('changes', { ...input, role: '项目管理员' }, 403)
    await send('admin/invites', undefined, 403)
    await send('admin/invites', { role: '开发工程师', project: 1 }, 403)
    await send('admin/member', { id: member, role: '测试工程师', projects: [1, 2] }, 403)
    await send('admin/revoke', { id: 1 }, 403)
    assert.equal((await send(files(id))).attachments[0].canDelete, false)
    assert.equal(await send(files(id) + '/' + file.id), 'visible')
    await send(files(id), Buffer.from('blocked'), 403)
    await send(files(id) + '/' + file.id, undefined, 403, 'DELETE')
    await send(files(hidden), undefined, 404)
    await send(files(hidden) + '/' + secret.id, undefined, 404)
    await send('changes', { kind: 'watch', watch: true, targets: [{ id: second }, { id: hidden }] }, 404)
  }
  assert.deepEqual(await admin('workspace'), before)

  const targets = [{ id: second }]
  const { cursor } = await viewer('sync')
  await viewer('changes', { kind: 'watch', watch: true, targets })
  await viewer('changes', { kind: 'seen' })
  await admin('changes', edit(hidden, 1, { priority: 0 }))
  const delta = await viewer('sync?cursor=' + cursor)
  assert.equal(delta.type, 'delta')
  assert.ok(delta.seen[observer])
  assert.deepEqual(delta.issues.map((i) => i.id), [second])
  assert.ok(delta.issues[0].followers.includes(observer))
  await admin('admin/member', setRole('产品经理', readonly))
  const blocked = await reporter('changes', { ...edit(id, 3, { state: 3 }), planVersion: 1 }, 400)
  assert.match(blocked.message, /提交验证方案/)
  await reporter('changes', archiveInput(id, 3))
  await reporter('changes', edit(id, 4, { state: 3 }))
  await reporter('changes', { kind: 'comment', targets, text: '协作已恢复' })
  await reporter(files(id) + '/' + file.id, undefined, 204, 'DELETE')
  await admin('changes', edit(second, 1, { state: 1 }))
  await admin('changes', edit(second, 2, { state: 2 }))
  await reporter('changes', edit(second, 3, { state: 3 }), 403)
  await reporter('changes', archiveInput(second, 3))
  await reporter('changes', edit(second, 4, { state: 3 }), 403)
  await admin('admin/member', setRole('测试工程师'))
  await reporter('changes', edit(second, 4, { state: 3 }))
  await admin('admin/member', setRole('观察员'))
  await admin('changes', edit(id, 5, { state: 0 }))
  assert.equal((await viewer('workspace')).issues.find((i) => i.id === id).owner, 0)

  const grant = { id: dev, role: '测试工程师', projects: [1, 2] }
  await admin('admin/member', grant)
  const owned = await reporter(files(id), Buffer.from('own'), 201)
  const old = await reporter('sync')
  for (const readOnly of [{ 3: 'all' }, { 1: 'admin' }, { '01': 'tests' }, [], null]) {
    await admin('admin/member', { ...grant, readOnly }, 400)
  }
  const mixed = { ...grant, readOnly: { 1: 'issues', 2: 'tests' } }
  await admin('admin/member', { ...mixed, base: grant })
  await admin('admin/member', { ...grant, readOnly: {}, base: grant }, 409)
  const fresh = await reporter('sync?cursor=' + old.cursor)
  assert.equal(fresh.type, 'reset')
  assert.deepEqual(fresh.members.find((m) => m.id === dev).readOnly, mixed.readOnly)
  assert.deepEqual((await viewer('workspace')).members.find((m) => m.id === dev).readOnly, { 1: 'issues' })
  const firstIssue = fresh.issues.find((i) => i.id === id)
  const other = fresh.issues.find((i) => i.id === hidden)
  const batch = [{ id: hidden, rev: other.rev }, { id, rev: firstIssue.rev }]
  await reporter('changes', { ...create('身份不符'), actor: owner }, 409)
  for (const input of [
    create('只读项目'), { kind: 'edit', fields: { priority: 1 }, targets: batch, project: 2 },
    { kind: 'comment', targets: batch, text: '跨项目', project: 2 },
    archiveInput(id, firstIssue.rev), { kind: 'baseline', action: 'freeze', project: 2 },
    { kind: 'testPlan', action: 'create', name: '禁止建计划', project: 2 },
    { kind: 'testLibrary', action: 'save', project: 2 },
  ]) await reporter('changes', { ...input, readOnly: {} }, 403)
  await admin('changes', edit(id, firstIssue.rev, { owner: dev }), 400)
  assert.deepEqual((await reporter('workspace')).issues, fresh.issues)
  assert.equal((await reporter(files(id))).attachments.find((f) => f.id === owned.id).canDelete, false)
  assert.equal(await reporter(files(id) + '/' + owned.id), 'own')
  await reporter(files(id) + '/' + owned.id, undefined, 403, 'DELETE')
  await reporter(files(id), Buffer.from('no'), 403)
  await reporter('changes', { kind: 'watch', watch: true, targets: [{ id: second }] })
  await reporter('changes', create('可写缺陷', 2))
  await reporter('changes', { kind: 'testPlan', action: 'create', name: '可写计划', project: 1 })
  await admin('changes', { kind: 'testLibrary', action: 'access', project: 2, member: dev, access: 'maintain', rev: 0 })
  await reporter('changes', { kind: 'testLibrary', action: 'plan', project: 2, items: [] }, 403)
  await admin('admin/member', { ...grant, workspace: true, projects: [] })
  await reporter('changes', create('工作区授权保留限制'), 403)
  await admin('admin/member', { ...grant, readOnly: {} })
  await reporter('changes', create('解除限制'))

  await admin('admin/member', setRole('开发工程师'))
  const { result: mine } = await reporter('changes', {
    ...create('我的缺陷'), fields: { title: '我的缺陷', owners: [owner, dev] },
  })
  const { result: theirs } = await admin('changes', create('其他人的缺陷'))
  const issues = async () => (await reporter('workspace')).issues.slice(0, 2)
  const initial = await issues()
  assert.deepEqual(initial[1].owners, [owner, dev])
  assert.deepEqual(initial[1].history[0].assignedIds, [owner, dev])
  for (const fields of [{ owner: dev }, { owners: [owner, dev] }, { state: 1 }, { state: 1, owner: dev }]) {
    await reporter('changes', { ...edit(theirs, 1, fields), role: roles[0], reporter: dev }, 403)
  }
  await reporter('changes', {
    ...edit(mine, 1, { owners: [dev], priority: 0 }), targets: [{ id: mine, rev: 1 }, { id: theirs, rev: 1 }],
  }, 403)
  for (const owners of [null, 1, [0], [owner, owner], [owner, '2'], [owner, observer], [owner, 9999]]) {
    await reporter('changes', edit(mine, 1, { owners }), 400)
  }
  await reporter('changes', edit(mine, 1, { owner, owners: [dev, owner] }), 400)
  assert.deepEqual(await issues(), initial)
  await admin('admin/member', { id: dev, role: '开发工程师', projects: [] }, 409)
  await reporter('changes', edit(mine, 1, { owner }))
  assert.equal((await issues())[1].owners, undefined)
  await admin('admin/member', setRole('测试工程师'))
  await reporter('changes', edit(theirs, 1, { owners: [dev, owner] }))
  await reporter('changes', edit(theirs, 2, { state: 1 }))
  await reporter('changes', edit(theirs, 3, { owners: [] }), 400)
  await admin('admin/member', setRole('开发工程师'))
  await reporter('changes', edit(theirs, 3, { owner: dev }), 403)
  await reporter('changes', edit(theirs, 3, { title: '仅修改标题' }))
  assert.deepEqual((await issues())[0].owners, [dev, owner])
}

test('SQLite HTTP: observer invitation, live role changes, project scope and write gates', async (t) => {
  const service = await startService({ filename: ':memory:', port: 0 })
  t.after(() => service.close())
  await exercise(service)
})

test('PostgreSQL HTTP: same permission contract on a temporary cluster', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const service = await startService({ teamPostgresUrl: url, port: 0 })
  try {
    await exercise(service)
  } finally {
    await service.close()
  }
})
