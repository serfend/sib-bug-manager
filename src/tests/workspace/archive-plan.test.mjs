import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'
import { moveBlocker } from '../../shared/workspace.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'

const plan = { name: '文档 A', steps: '第一行\n第二行', expected: '预期文本', conclusion: '' }
const archive = { kind: 'archivePlan', actor: 2, project: 1, targets: [{ id: 1, rev: 1 }], plan }

test('neither a draft nor a malformed counter unlocks acceptance, even for an admin', () => {
  const user = { id: 1, role: '项目管理员' }
  for (const planVersion of [undefined, 0, -1, '1', false, true, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) {
    assert.equal(moveBlocker({ state: 2, planVersion, plan }, 3, user), 'plan')
  }
})

function fixture(t) {
  const store = fixtureStore(':memory:', 2)
  t.after(store.close)
  const members = store.getMembers()
  members[1].projects = [1]
  store.set('members', members)
  return store
}

test('historical closed issues can still be edited and reopened without backfilling an archive', (t) => {
  const store = fixture(t)
  store.saveIssue({ ...store.getIssue(1), state: 3 })
  const edit = (fields) => store.mutate({
    actor: 1, kind: 'edit', fields, targets: [{ id: 1, rev: store.getIssue(1).rev }],
  })
  edit({ state: 3, title: '补充历史标题' })
  assert.equal(store.getIssue(1).title, '补充历史标题')
  for (const state of [0, 1, 2]) edit({ state })
  assert.throws(() => edit({ state: 3 }), { status: 400, message: /提交验证方案/ })
  assert.equal(store.getIssue(1).state, 2)
})

test('acceptance requires an earlier, committed archive on each issue, including mixed batch edits', (t) => {
  const store = fixture(t)
  const ids = [1, 2]
  const target = (id) => ({ id, rev: store.getIssue(id).rev })
  const edit = (state, extra = {}) => ({
    actor: 1, kind: 'edit', fields: { state, ...extra }, targets: ids.map(target),
  })
  store.mutate(edit(1))
  store.mutate(edit(2))
  store.mutate({ ...archive, targets: [target(1)] })
  store.mutate({ kind: 'comment', actor: 1, text: '归档了验证方案 V1', targets: [target(2)] })
  const before = store.snapshot()
  const close = edit(3, { priority: 0 })
  const missing = { status: 400, message: /SIB-2.*提交验证方案/ }
  assert.throws(() => store.mutate(close), missing)
  assert.throws(() => store.mutate({
    ...close, plan, planVersion: 1, targets: [{ ...target(2), planVersion: 1, archivedPlan: plan }],
  }), missing)
  for (const fields of [{ planVersion: 1 }, { archivedPlan: plan }, { history: store.getIssue(1).history }]) {
    assert.throws(() => store.mutate({ ...close, fields: { ...fields, state: 3 } }), { status: 400 })
  }
  assert.deepEqual(store.snapshot(), before)
  store.mutate({ ...archive, actor: 1, project: 2, targets: [target(2)] })
  assert.equal(store.getIssue(2).state, 2)
  assert.throws(() => store.mutate(close), { status: 409 })
  store.mutate(edit(3))
  for (const id of ids) {
    const issue = store.getIssue(id)
    assert.equal(issue.history.at(-2).archivedPlan.version, 1)
    assert.equal(issue.history.at(-1).toState, 3)
  }
  for (const state of [0, 1, 2, 3]) store.mutate(edit(state))
  assert.equal(store.getIssue(1).planVersion, 1)
})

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

test('structured verification fields are validated and stored on the archived version only', (t) => {
  const store = fixture(t)
  const fields = {
    ...plan, faultGroup: '显示故障', faultDetail: '亮度异常', description: '唤醒设备\n亮度未恢复',
    evidence: 'https://example.org/video/42', mainline: '否', cause: '恢复参数错误',
    module: '系统设置', issueType: '功能', stage: '回归测试',
  }
  store.mutate({ ...archive, plan: { ...fields, cause: ' 恢复参数错误 ' } })
  const first = store.getIssue(1)
  assert.deepEqual(first.history.at(-1).archivedPlan, { ...fields, version: 1 })
  const next = { ...archive, targets: [{ id: 1, rev: first.rev }], basedOn: 1 }
  for (const patch of [
    { faultGroup: 'x'.repeat(121) }, { faultDetail: 'a\nb' }, { description: false }, { cause: '\0' },
    { stage: '未知阶段' }, { mainline: 1 }, { mainline: '未知' }, { issueType: '无效' }, { module: [] },
    { evidence: 'javascript:alert(1)' }, { evidence: 'attachment:-1' }, { evidence: 'attachment:1/2' },
    { evidence: 'attachment:1,1' }, { evidence: 'attachment:1,' }, { evidence: 'attachment:1,0' },
    { evidence: 'attachment:3,9007199254740992' }, { evidence: 'attachment:1,2,3,4,5,6,7,8,9,10,11' },
    { evidence: 'https://user:pass@example.org/video' },
  ]) {
    assert.throws(() => store.mutate({ ...next, plan: { ...fields, ...patch } }), { status: 400 })
  }
  assert.deepEqual(store.getIssue(1), first)
  store.mutate({ ...next, plan: { ...plan, faultGroup: '  ', stage: '' } })
  assert.deepEqual(store.getIssue(1).history.at(-1).archivedPlan, { ...plan, version: 2, basedOn: 1 })
})

test('archived screenshots preserve single references and the order of multiple references', (t) => {
  const store = fixture(t)
  const evidence = ['attachment:23', 'attachment:23,5,19']
  for (const value of evidence) {
    store.mutate({ ...archive, targets: [{ id: 1, rev: store.getIssue(1).rev }], plan: { ...plan, evidence: value } })
  }
  assert.deepEqual(store.getIssue(1).history.slice(-2).map((event) => event.archivedPlan.evidence), evidence)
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
