import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteAttachments } from '../../api/sqlite/sqlite-attachments.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { roles } from '../../shared/workspace.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

// Use the public store operations, including actual account creation and session lookup.
async function exercise(store, clock) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const expires = clock.now + 60000
  async function register(login, options) {
    const id = await accounts.register({
      login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
    }, { digest: login, previous: '', expires })
    const actor = await accounts.current(login)
    assert.equal(actor.id, id)
    return {
      id,
      snapshot: () => store.snapshot(actor, login),
      async change(input) {
        clock.now++
        return store.mutate({ ...input, actor: id }, login)
      },
    }
  }
  const admin = await register('admin', { first: true })
  assert.deepEqual((await admin.snapshot()).projects, [])
  assert.equal(await admin.change({ kind: 'project', name: 'A' }), 1)
  await accounts.createInvite('admin', { code: 'join', role: roles[1], project: 1, expires })
  const member = await register('member', { code: 'join' })
  const project = await admin.change({ kind: 'project', name: 'B', parentId: 1 })
  await admin.change({ kind: 'rename', project, name: 'B2' })
  assert.deepEqual((await admin.snapshot()).projects[1], { id: project, name: 'B2', parentId: 1 })
  await assert.rejects(admin.change({ kind: 'rename', project: 1, name: 'A', parentId: project }), { status: 400 })
  await admin.change({ kind: 'rename', project, name: 'B2', parentId: null, baseParentId: 1 })
  assert.deepEqual((await admin.snapshot()).projects[1], { id: project, name: 'B2' })
  await assert.rejects(
    admin.change({ kind: 'rename', project, name: 'stale', baseName: 'B' }),
    { status: 409 },
  )
  await admin.change({ kind: 'rename', project, name: 'B3', baseName: 'B2', parentId: 1, baseParentId: null })
  assert.equal((await admin.snapshot()).projects.find((p) => p.id === project).name, 'B3')
  const sampleChange = { changed: true, content: '外壳标识调整', verification: 'both' }
  const planId = await member.change({ kind: 'testPlan', project: 1, action: 'create', name: '执行计划' })
  await member.change({ kind: 'testPlan', project: 1, planId, rev: 1, action: 'saveCase',
    fields: { code: 'T1', title: '同步', module: '导入' } })
  await admin.change({ kind: 'testPlan', project: 1, planId, rev: 2, action: 'execute', caseId: 1, result: 1 })
  await admin.change({ kind: 'addProductModel', project: 1, name: 'A-01' })
  const id = await admin.change({
    kind: 'create', project: 1,
    fields: { title: 'A1', tags: [2, 0, 2], owner: member.id, productModel: 'A-01', sampleChange,
      testLink: { planId, caseId: 1 }, severity: '一般' },
  })
  const other = await admin.change({ kind: 'create', project, fields: { title: 'B1' } })
  const targets = [{ id, rev: 1 }]
  const created = (await member.snapshot()).issues[0]
  assert.deepEqual(created.tags, [2, 0, 2])
  const tagId = await admin.change({ kind: 'tag', project: 1, action: 'save', rev: 0,
    fields: { name: '射频', parentId: 6, color: '#008799', description: '天线' } })
  assert.equal((await member.snapshot()).projects[0].tagCatalog.items.at(-1).id, tagId)
  assert.deepEqual(created.sampleChange, sampleChange)
  await member.change({
    kind: 'edit', targets, fields: { state: 1, tags: [1, 2, tagId], sampleChange: { verification: 'inVivo' } },
  })
  const through = (await member.snapshot()).issues[0].history.at(-1).time
  await admin.change({ kind: 'comment', targets, text: '新消息' })
  await member.change({ kind: 'seen', through })
  const inbox = await member.snapshot()
  assert.equal(inbox.seen[member.id], through)
  assert.ok(inbox.issues[0].history.at(-1).time > through)
  await member.change({ kind: 'comment', targets, text: '  已确认  ' })
  await member.change({ kind: 'watch', targets, watch: true })
  await member.change({ kind: 'seen' })
  const before = await admin.snapshot()
  const edit = { kind: 'edit', fields: { priority: 0 }, targets: [{ id, rev: 2 }, { id: other, rev: 0 }] }
  await assert.rejects(member.change(edit), { status: 404 })
  await assert.rejects(admin.change(edit), { status: 409 })
  await assert.rejects(
    admin.change({ kind: 'comment', targets: [{ id: other }, { id }, { id }], text: '重复' }),
    { status: 400 },
  )
  assert.deepEqual(await admin.snapshot(), before)
  await admin.change({ kind: 'watch', targets: [{ id: other }], watch: false })
  assert.deepEqual((await admin.snapshot()).issues.find((issue) => issue.id === other).followers, [])
  // Keep the admin first on A1 while restoring their subscription to B1.
  await admin.change({ kind: 'watch', targets: [{ id }, { id: other }], watch: true })
  assert.deepEqual(await admin.snapshot(), before)
  const view = await member.snapshot()
  assert.deepEqual(view.projects.map((item) => item.id), [1])
  assert.deepEqual(view.issues.map((item) => item.id), [id])
  assert.equal(view.issues[0].rev, 2)
  assert.deepEqual(view.issues[0].tags, [1, 2, tagId])
  assert.deepEqual(view.issues[0].sampleChange, { verification: 'inVivo' })
  assert.deepEqual(view.issues[0].followers, [admin.id, member.id])
  assert.equal(view.issues[0].history.at(-1).text, '已确认')
  // A delayed writer with an older clock must not make notifications unread again.
  clock.now -= 10
  await member.change({ kind: 'seen' })
  assert.deepEqual(await member.snapshot(), view)
  async function transition(rev, state) {
    await admin.change({ kind: 'edit', targets: [{ id, rev }], fields: { state } })
    return (await admin.snapshot()).issues.find((item) => item.id === id)
  }
  assert.equal((await transition(2, 2)).owner, member.id)
  await assert.rejects(transition(3, 3), { status: 400, message: /提交验证方案/ })
  const plan = { name: '标识复核', steps: '核对记录', expected: '记录一致', conclusion: '' }
  await member.change({ kind: 'archivePlan', targets: [{ id, rev: 3 }], plan })
  await transition(4, 3)
  // A state-only write must check the assignee even when the actor is someone else.
  assert.equal((await transition(5, 0)).owner, member.id)
  assert.equal((await transition(6, 1)).owner, member.id)
  await transition(7, 2)
  await transition(8, 3)
  await accounts.changeMember('admin', () => ({ id: member.id, role: roles[1], projects: [project] }))
  await admin.change({ kind: 'edit', targets: [{ id, rev: 9 }], fields: { title: 'A1 revised' } })
  assert.equal((await admin.snapshot()).issues.find((item) => item.id === id).owner, member.id)
  const reopened = await transition(10, 0)
  assert.equal(reopened.owner, 0)
  const claimed = await transition(11, 1)
  assert.equal(claimed.owner, admin.id)
  // The issue and its history use separate extension fields in both stores.
  assert.equal(claimed.planVersion, 1)
  // Simulate a slow upload: the role changes between authorization and storage.
  const attachments = store.attachments ?? sqliteAttachments(store)
  const ctx = { issue: other, session: 'member', recheck: () => accounts.current('member') }
  await attachments.authorize(await accounts.current('member'), ctx, 'POST')
  await accounts.changeMember('admin', () => ({ id: member.id, role: '观察员', projects: [1, project] }))
  await assert.rejects(
    async () => attachments.upload(ctx, { data: Buffer.from('late') }, () => assert.fail('unexpected write')),
    { status: 403 },
  )
  assert.deepEqual((await attachments.list(ctx)).files, [])
  const latest = [{ id, rev: claimed.rev }]
  await assert.rejects(member.change({ kind: 'archivePlan', targets: latest, plan }), { status: 403 })
  await assert.rejects(admin.change({ kind: 'archivePlan', targets: [{ id, rev: reopened.rev }], plan }), { status: 409 })
  await admin.change({ kind: 'archivePlan', targets: latest, plan: { ...plan, conclusion: '一致' }, basedOn: 1 })
  await admin.change({ kind: 'edit', targets: [{ id, rev: claimed.rev + 1 }], fields: { priority: 1 } })
  const archived = (await admin.snapshot()).issues.find((item) => item.id === id)
  assert.equal(archived.productModel, 'A-01')
  assert.deepEqual(archived.sampleChange, { verification: 'inVivo' })
  assert.equal(archived.planVersion, 2)
  assert.deepEqual(archived.history.flatMap((event) => event.archivedPlan ?? []), [
    { ...plan, version: 1 }, { ...plan, version: 2, basedOn: 1, conclusion: '一致' },
  ])
  await accounts.createInvite('admin', { code: 'all', role: '观察员', project: null, expires })
  assert.equal((await accounts.preview('all')).project, null)
  await accounts.acceptInvite('member', 'all')
  const future = await admin.change({ kind: 'project', name: 'C' })
  await admin.change({ kind: 'create', project: future, fields: { title: 'C1' } })
  const shared = await store.snapshot(await accounts.current('member'), 'member')
  assert.ok(shared.issues.some((i) => i.project === future))
  assert.equal(shared.members.find((m) => m.id === member.id).workspace, true)
  return { admin: before, member: view, reopened, claimed, archived, shared }
}

test('SQLite and PostgreSQL preserve identical workspace snapshots, visibility and rollback', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const pg = await openTeamPostgres(url)
  const sqlite = openStore(':memory:')
  const start = Date.now()
  const clock = { now: start }
  const now = t.mock.method(Date, 'now', () => clock.now)
  try {
    const expected = await exercise(pg, clock)
    clock.now = start
    assert.deepEqual(await exercise(sqlite, clock), expected)
  } finally {
    now.mock.restore()
    sqlite.close()
    await pg.close()
  }
})
