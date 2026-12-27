import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'

const plan = { name: '文档 A', steps: '第一行\n第二行', expected: '预期文本', conclusion: '' }
const archive = { kind: 'archivePlan', actor: 2, project: 1, targets: [{ id: 1, rev: 1 }], plan }

function fixture(t) {
  const store = fixtureStore(':memory:', 2)
  t.after(store.close)
  const members = store.getMembers()
  members[1].projects = [1]
  store.set('members', members)
  return store
}

test('plan versions append to partial histories and survive ordinary edits, comments and watches', (t) => {
  const store = fixture(t)
  const old = store.getIssue(1)
  assert.equal(old.planVersion, undefined)
  store.saveIssue({ ...old, extension: 'legacy' })
  const now = t.mock.method(Date, 'now', () => old.created + 100)
  store.mutate({ ...archive, time: 42, user: 99, version: 70, plan: { ...plan, name: '  文档 A  ' } })
  now.mock.restore()
  const first = store.getIssue(1)
  const event = {
    user: 2, time: old.created + 100, action: '归档了验证方案 V1', archivedPlan: { ...plan, version: 1 },
  }
  assert.deepEqual(first, {
    ...old, extension: 'legacy', rev: 2, updated: event.time, planVersion: 1, history: [...old.history, event],
  })
  assert.throws(() => store.mutate(archive), { status: 409 })
  assert.throws(() => store.mutate({ ...archive, kind: 'edit', fields: { title: '过期' } }), { status: 409 })
  const targets = [{ id: 1, rev: 2 }]
  store.mutate({ kind: 'edit', actor: 1, targets, fields: { priority: 1 } })
  store.mutate({ kind: 'comment', actor: 2, targets, text: '评论' })
  store.mutate({ kind: 'watch', actor: 2, targets, watch: true })
  assert.throws(() => store.mutate({ ...archive, targets }), { status: 409 })
  const before = store.getIssue(1)
  store.mutate({ ...archive, targets: [{ id: 1, rev: 3 }], plan: { name: '文档 B', steps: '文本' } })
  store.mutate({ ...archive, targets: [{ id: 1, rev: 4 }], basedOn: 1, plan: { ...plan, conclusion: '已记录' } })
  const last = store.getIssue(1)
  assert.equal(last.rev, 5)
  assert.equal(last.planVersion, 3)
  assert.equal(last.extension, 'legacy')
  assert.deepEqual(last.history.slice(0, -2), before.history)
  assert.deepEqual(last.history.filter((e) => e.archivedPlan).map((e) => e.archivedPlan), [
    event.archivedPlan,
    { name: '文档 B', steps: '文本', expected: '', conclusion: '', version: 2 },
    { ...plan, conclusion: '已记录', version: 3, basedOn: 1 },
  ])
  assert.deepEqual(last.followers, [1, 2])
  assert.equal(last.priority, 1)
  assert.equal(store.getIssue(2).planVersion, undefined)
})

test('invalid fields, invented provenance, bulk archives and history injection cannot modify the issue', (t) => {
  const store = fixture(t)
  store.mutate(archive)
  const before = store.snapshot()
  const input = { ...archive, targets: [{ id: 1, rev: 2 }] }
  for (const invalid of [
    undefined, null, [], '文档', {}, { ...plan, version: 3 }, { ...plan, user: 1 }, { ...plan, time: 1 },
    { ...plan, name: ' ' }, { ...plan, name: 'a\nb' }, { ...plan, steps: '\t ' }, { ...plan, steps: 2 },
    { ...plan, expected: false }, { ...plan, conclusion: [] }, { ...plan, conclusion: null },
    { ...plan, name: 'x'.repeat(121) }, { ...plan, steps: 'x'.repeat(5001) },
    { ...plan, expected: 'x'.repeat(2001) }, { ...plan, conclusion: 'x'.repeat(2001) },
    { ...plan, steps: 'a\0b' }, { ...plan, conclusion: '\ud800' },
  ]) {
    assert.throws(() => store.mutate({ ...input, plan: invalid }), { status: 400 })
  }
  for (const basedOn of [null, 0, 2, '1', 1.2]) {
    assert.throws(() => store.mutate({ ...input, basedOn }), { status: 400 })
  }
  for (const targets of [[], [{ id: 1, rev: 2 }, { id: 2, rev: 1 }]]) {
    assert.throws(() => store.mutate({ ...input, targets }), { status: 400 })
  }
  for (const injected of [{ planVersion: 0 }, { history: [] }, { archivedPlan: plan }]) {
    for (const kind of ['create', 'edit']) {
      assert.throws(() => store.mutate({ ...input, kind, fields: { title: '伪造', ...injected } }), { status: 400 })
    }
  }
  assert.throws(() => store.mutate({ ...input, targets: [{ id: 1 }] }), { status: 409 })
  assert.deepEqual(store.snapshot(), before)
})

test('plan sync journals only IDs; project checks cover writes, snapshots and deltas', async (t) => {
  const store = fixture(t)
  const sync = createWorkspaceSync(sqliteSyncSource(store))
  const [admin, member] = store.getMembers()
  const a = await sync.read(admin)
  const b = await sync.read(member)
  const hidden = { ...archive, targets: [{ id: 2, rev: 1 }] }
  assert.throws(() => store.mutate(hidden), { status: 404 })
  assert.throws(() => store.mutate({ ...hidden, actor: 1 }), { status: 404 })
  store.mutate({ ...hidden, actor: 1, project: 2 })
  sync.record(committedChange(hidden))
  const invisible = await sync.read(member, { cursor: b.cursor })
  assert.equal(invisible.type, 'delta')
  assert.equal(invisible.issues, undefined)
  assert.deepEqual(store.snapshot(member).issues, b.issues)
  store.mutate(archive)
  assert.deepEqual(committedChange(archive), { issues: [1] })
  sync.record(committedChange(archive))
  const visible = await sync.read(member, { cursor: invisible.cursor })
  assert.equal(visible.type, 'delta')
  assert.deepEqual(visible.issues, [store.getIssue(1)])
  const both = await sync.read(admin, { cursor: a.cursor })
  assert.deepEqual(both.issues, [store.getIssue(2), store.getIssue(1)])
})
