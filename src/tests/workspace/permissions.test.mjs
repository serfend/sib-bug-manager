import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startService } from '../../api/service.mjs'
import { readRoleCatalog, resolveRoles, validRoleCatalog } from '../../api/workspace/roles.mjs'
import { canMove, roles } from '../../shared/workspace.mjs'
import {
  assignableRoles, canChange, canChat, canCollaborate, canDeleteAttachment, canIssue, defaultRoles, hasAccess,
  canWriteBaselines, canWriteTests, effectivePermissions, libraryAccess,
  issueActionKeys, issueScope,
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

test('saved legacy roles retain their names and actual permissions independently of their IDs', () => {
  const saved = [
    { id: roles[0], name: '管理员', level: '管理', description: '' },
    { id: roles[2], name: '复核', level: '协作', description: '' },
    { id: 'old', name: '评审组', level: '验收', description: '' },
    { id: roles[1], name: '查看组', level: '只读', description: '' },
  ]
  const catalog = readRoleCatalog(JSON.stringify(saved))
  const members = saved.map(({ id }, i) => ({ id: i + 1, role: id, projects: [1] }))
  assert.ok(validRoleCatalog(catalog, members))
  assert.ok(catalog.every((r) => !('level' in r)))
  const [, own, all, read] = resolveRoles(members, catalog)
  assert.equal(own.roleName, '复核')
  assert.equal(issueScope(own, 'accept'), 'reported')
  assert.equal(issueScope(all, 'accept'), 'all')
  assert.equal(canCollaborate(read), false)
})

test('permissions combine through multiple parents without bypassing project limits or other modules', () => {
  const catalog = [
    ...defaultRoles,
    { id: 'a', parentId: '观察员', permissions: { edit: 'all', accept: 'reported', testLibrary: 'all' } },
    { id: 'b', parentId: 'a', permissions: { edit: 'none', baseline: 'all' } },
    { id: 'c', parentId: 'b', permissions: { comment: 'all' } },
  ]
  const m = { id: 7, role: 'c', projects: [1], rolePermissions: effectivePermissions(catalog, 'c') }
  assert.equal(issueScope(m, 'edit'), 'none')
  assert.equal(issueScope(m, 'comment'), 'all')
  assert.equal(issueScope({ ...m, issueRules: { 1: { accept: 'assigned' } } }, 'accept', 1), 'both')
  assert.equal(canWriteTests(m, 1), false)
  assert.equal(canChat(m, 1), false)
  assert.equal(canWriteBaselines(m, 1), true)
  assert.equal(libraryAccess(m, { id: 1 }), 'maintain')
  assert.equal(libraryAccess({ ...m, rolePermissions: { comment: 'all' } }, { id: 1, libraryPolicy: { grants: { 7: 'maintain' } } }), 'read')
  assert.equal(canWriteBaselines({ ...m, readOnly: { 1: 'tests' } }, 1), false)
  assert.equal(canChange(m, 'project'), false)
})

test('action restrictions narrow roles and cover every workflow without conflating release and acceptance', () => {
  const user = { role: '测试工程师', id: 7, projects: [1] }
  const issue = { project: 1, reporter: 8, owner: 9, owners: [9, 7], planVersion: 1 }
  for (const action of issueActionKeys) {
    assert.ok(canIssue(user, action, issue))
    assert.ok(!canIssue({ ...user, readOnly: { 1: 'issues' } }, action, issue))
    assert.ok(!canIssue({ ...user, issueRules: { 1: { [action]: 'none' } } }, action, issue))
    assert.ok(!canIssue({ ...user, role: '观察员' }, action, issue))
    assert.ok(!canIssue({ ...user, projects: [] }, action, issue))
  }
  for (const action of ['assign', 'accept', 'duplicate']) {
    assert.ok(!canIssue({ ...user, role: '开发工程师' }, action, issue))
    assert.ok(!canIssue({ ...user, role: '产品经理' }, action, issue))
    const scoped = { ...user, issueRules: { 1: { [action]: 'assigned' } } }
    assert.ok(canIssue(scoped, action, issue))
    const developer = { ...scoped, role: '开发工程师' }
    assert.ok(!canIssue(developer, action, issue))
    assert.ok(!canIssue(developer, action, { ...issue, reporter: user.id, owners: undefined }))
    assert.ok(canIssue(developer, action, { ...issue, reporter: user.id }))
  }
  assert.equal(issueScope(user, 'toString', 1), 'none')
  for (const [workflow, state, next, action] of [
    ['legacy', 0, 1, 'progress'], ['legacy', 1, 0, 'return'], ['legacy', 1, 2, 'resolve'],
    ['legacy', 2, 1, 'return'], ['scrum', 2, 1, 'return'],
    ['legacy', 2, 3, 'accept'], ['legacy', 3, 0, 'reopen'], ['kanban', 2, 3, 'accept'],
    ['kanban', 0, 5, 'reject'], ['kanban', 0, 6, 'suspend'], ['scrum', 2, 5, 'release'],
    ['scrum', 2, 4, 'reopen'], ['scrum', 3, 0, 'reopen'], ['hybrid', 3, 2, 'reopen'], ['waterfall', 3, 2, 'resolve'],
  ]) {
    const target = { ...issue, state, workflow }
    assert.ok(canMove(target, next, user))
    assert.ok(!canMove(target, next, { ...user, issueRules: { 1: { [action]: 'none' } } }))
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

  const { result: shared } = await admin('changes', { ...create('共同负责'), fields: { title: '共同负责', owners: [owner, dev] } })
  const { result: outside } = await admin('changes', create('其他人的待办'))
  const rules = { create: 'none', edit: 'assigned', priority: 'assigned', tags: 'none', comment: 'related',
    upload: 'assigned', deleteAttachment: 'none', linkTests: 'none', sampleChange: 'none',
    archivePlan: 'none', accept: 'none', duplicate: 'none', progress: 'assigned' }
  const limited = { ...grant, issueRules: { 1: rules, 2: { edit: 'none' } } }
  for (const issueRules of [null, [], { 1: {} }, { 1: [] }, { 1: { edit: 'all' } }, { 1: { create: 'assigned' } },
    { 1: { constructor: 'none' } }, { '01': rules }, { 3: rules }]) {
    await admin('admin/member', { ...grant, issueRules }, 400)
  }
  const beforeRules = await reporter('sync')
  await admin('admin/member', limited)
  const updated = await reporter('sync?cursor=' + beforeRules.cursor)
  assert.equal(updated.type, 'reset')
  assert.deepEqual(updated.members.find((m) => m.id === dev).issueRules, limited.issueRules)
  assert.deepEqual((await viewer('workspace')).members.find((m) => m.id === dev).issueRules, { 1: rules })
  await admin('admin/member', { ...grant, issueRules: {}, base: grant }, 409)
  await admin('admin/member', grant) // An older client must not reset action restrictions.
  const both = [{ id: shared, rev: 1 }, { id: outside, rev: 1 }]
  for (const input of [
    create('无权创建'), edit(outside, 1, { owner: dev, title: '先指派后改标题' }),
    edit(outside, 1, { owners: [dev], state: 1 }), edit(shared, 1, { tags: [1] }),
    edit(shared, 1, { testLink: null }), edit(shared, 1, { testLinks: [] }),
    edit(shared, 1, { sampleChange: { changed: false } }), archiveInput(shared, 1),
    { kind: 'edit', targets: both, fields: { priority: 0 }, project: 2 },
    { kind: 'comment', targets: both, text: '单条越权，全批回滚' },
  ]) await reporter('changes', { ...input, issueRules: {}, reporter: dev }, 403)
  await reporter('changes', { kind: 'duplicate', action: 'merge', project: 1, targets: both }, 403)
  assert.deepEqual((await reporter('workspace')).issues, updated.issues)
  await reporter('changes', edit(shared, 1, { title: '共同负责人可编辑', priority: 0 }))
  await reporter('changes', { kind: 'comment', targets: [{ id: shared }], text: '已核对' })
  await reporter('changes', create('未限制的项目可新建', 2))
  await reporter(files(outside), Buffer.from('blocked'), 403)
  const stored = await reporter(files(shared), Buffer.from('allowed'), 201)
  assert.equal(stored.canDelete, false)
  await reporter(files(shared) + '/' + stored.id, undefined, 403, 'DELETE')
  await admin('admin/member', { ...grant, base: limited, issueRules: { 1: {
    edit: 'none', assign: 'none', upload: 'none', priority: 'none', linkTests: 'none', tags: 'none',
  } } })
  await reporter(files(shared) + '/' + stored.id, undefined, 204, 'DELETE')
  await reporter('changes', edit(outside, 1, { state: 1 }), 403)
  for (const fields of [{ owner: dev }, { priority: 1 }, { tags: [0] }, { testLink: { planId: 1 } }]) {
    await reporter('changes', { ...create('受限字段'), fields: { title: '受限字段', ...fields } }, 403)
  }
  const { result: newId } = await reporter('changes', {
    ...create('只允许新建'), fields: { title: '只允许新建', priority: 2, tags: [], owner: 0 },
  })
  await reporter('changes', edit(newId, 1, { title: '不能修改' }), 403)
  await admin('admin/member', { ...grant, issueRules: {} })
  await reporter('changes', edit(newId, 1, { title: '解除限制' }))
  await exerciseRoles(service, admin, owner, reporter, grant)
}

async function exerciseRoles(service, admin, owner, reporter, grant) {
  const dev = grant.id
  const write = (input, status) => admin('admin/roles', { actor: owner, ...input }, status)
  const add = { action: 'create', name: '联合验收', parentId: '产品经理',
    permissions: { accept: 'all', edit: 'none', testPlan: 'none' } }
  await reporter('admin/roles', { actor: dev, ...add }, 403)
  await write({ ...add, parentId: roles[0] }, 403)
  await write({ ...add, parentId: 'missing' }, 409)
  await write({ ...add, level: '管理' }, 400)
  for (const permissions of [{ admin: 'all' }, { edit: 'reported' }, { edit: 'yes' }, [], null])
    await write({ ...add, permissions }, 400)
  await write({ ...add, name: '   ' }, 400)
  await write({ ...add, name: ' 产品经理 ' }, 409)
  const [root, , tester, product] = defaultRoles
  await write({ ...root, action: 'delete', base: root }, 403)
  await write({ ...root, action: 'update', permissions: {}, base: root }, 403)
  await write({ ...root, action: 'update', name: '团队管理员', base: root })
  await write({ ...tester, action: 'update', base: tester, name: '核对员', permissions: {} })
  await write({ ...tester, action: 'update', base: tester }, 409)
  await reporter('changes', create('降级后不可新建'), 403)
  const team = await admin('sync')
  assert.equal(team.members.find((m) => m.id === dev).roleName, '核对员')
  assert.equal(team.members.find((m) => m.id === owner).roleName, '团队管理员')
  const { id } = await write(add)
  const delta = await admin('sync?cursor=' + encodeURIComponent(team.cursor))
  const base = delta.roleCatalog.find((r) => r.id === id)
  assert.deepEqual(base.permissions, add.permissions)
  await write({ ...base, action: 'update', base, parentId: id }, 400)
  await write({ ...product, action: 'update', base: product, parentId: id }, 400)
  await write({ action: 'delete', base: product, id: product.id }, 409)
  const { code } = await admin('admin/invites', { project: 1, role: id })
  await write({ action: 'delete', id, base }, 409)
  const updatedRole = { ...base, name: '交付验收', description: '负责交付前核对' }
  await write({ ...updatedRole, action: 'update', base })
  const invited = client(service)
  assert.equal((await invited('auth/invite', { code })).roleName, updatedRole.name)
  const { member } = await invited('auth/register', { name: '罗青', login: 'acceptor', code, password })
  await write({ action: 'delete', id, base: updatedRole }, 409)
  const { result } = await invited('changes', create('继承新建权限'))
  await invited('changes', edit(result, 1, { title: '独立禁用编辑' }), 403)
  const info = (await invited('workspace')).members.find((m) => m.id === member)
  assert.ok(canIssue(info, 'accept', { reporter: dev, project: 1 }))
  await admin('admin/member', { ...grant, role: id, readOnly: { 1: 'issues' } })
  await reporter('changes', create('独立限制仍然生效'), 403)
  await reporter('changes', create('可在其他项目新建', 2))
  const before = await invited('sync')
  const restricted = { ...product, permissions: { comment: 'all', edit: 'all' } }
  await write({ ...restricted, action: 'update', base: product })
  const after = await invited('sync?cursor=' + encodeURIComponent(before.cursor))
  assert.equal(after.type, 'reset')
  assert.deepEqual(after.members.find((m) => m.id === member).rolePermissions, { comment: 'all', accept: 'all' })
  await invited('changes', create('父角色已撤销新建权限'), 403)
  await invited('changes', edit(result, 1, { title: '仍然禁止编辑' }), 403)
  await invited('changes', { kind: 'comment', targets: [{ id: result }], text: '继承评论权限' })
  await admin('admin/member', grant)
  await admin('admin/member', { id: member, role: '观察员', projects: [1] })
  await write({ action: 'delete', id, base: updatedRole })
  await admin('admin/invites', { project: 1, role: id }, 400)
  await admin('admin/member', { ...grant, role: id }, 403)
  await write({ action: 'delete', id: product.id, base: restricted })
  assert.ok(!(await admin('workspace')).roleCatalog.some((r) => r.id === id || r.id === product.id))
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
