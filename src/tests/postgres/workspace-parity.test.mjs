import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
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
  const admin = await register('admin', { first: true, project: 'A' })
  await accounts.createInvite('admin', { code: 'join', role: roles[1], project: 1, expires })
  const member = await register('member', { code: 'join' })
  const project = await admin.change({ kind: 'project', name: 'B' })
  await admin.change({ kind: 'rename', project, name: 'B2' })
  await assert.rejects(
    admin.change({ kind: 'rename', project, name: 'stale', baseName: 'B' }),
    { status: 409 },
  )
  await admin.change({ kind: 'rename', project, name: 'B3', baseName: 'B2' })
  assert.equal((await admin.snapshot()).projects.find((p) => p.id === project).name, 'B3')
  const id = await admin.change({
    kind: 'create', project: 1, fields: { title: 'A1', tags: [2, 0, 2], owner: member.id },
  })
  const other = await admin.change({ kind: 'create', project, fields: { title: 'B1' } })
  const targets = [{ id, rev: 1 }]
  assert.deepEqual((await member.snapshot()).issues[0].tags, [2, 0, 2])
  await member.change({ kind: 'edit', targets, fields: { state: 1, tags: [1, 2] } })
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
  await transition(3, 3)
  // A state-only write must check the assignee even when the actor is someone else.
  assert.equal((await transition(4, 0)).owner, member.id)
  assert.equal((await transition(5, 1)).owner, member.id)
  await transition(6, 2)
  await transition(7, 3)
  await accounts.changeMember('admin', () => ({ id: member.id, role: roles[1], projects: [project] }))
  await admin.change({ kind: 'edit', targets: [{ id, rev: 8 }], fields: { title: 'A1 revised' } })
  assert.equal((await admin.snapshot()).issues.find((item) => item.id === id).owner, member.id)
  const reopened = await transition(9, 0)
  assert.equal(reopened.owner, 0)
  const claimed = await transition(10, 1)
  assert.equal(claimed.owner, admin.id)
  const plan = { name: '文档', steps: '一\n二', expected: '', conclusion: '' }
  const archive = { kind: 'archivePlan', project, targets: [{ id: other, rev: 1 }], plan }
  await member.change(archive)
  await assert.rejects(admin.change(archive), { status: 409 })
  await admin.change({ ...archive, targets: [{ id: other, rev: 2 }], basedOn: 1, plan: { ...plan, conclusion: '记录' } })
  const archived = (await member.snapshot()).issues.find((item) => item.id === other)
  assert.equal(archived.rev, 3)
  assert.equal(archived.planVersion, 2)
  assert.deepEqual(archived.history.slice(1).map((event) => event.archivedPlan), [
    { ...plan, version: 1 }, { ...plan, conclusion: '记录', version: 2, basedOn: 1 },
  ])
  return { admin: before, member: view, reopened, claimed, archived }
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
