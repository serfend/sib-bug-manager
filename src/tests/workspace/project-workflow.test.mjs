import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createFeishuNotifier } from '../../api/notifications/feishu.mjs'
import { fixtureStore } from '../fixtures/store.mjs'
import { archiveInput } from '../fixtures/verification-plan.mjs'

function setup(t) {
  const store = fixtureStore()
  t.after(store.close)
  const members = store.getMembers()
  for (const member of members) member.workspace = true
  members[3].role = '观察员'
  store.set('members', members)
  const project = (name, workflow, parentId) => store.mutate({ kind: 'project', actor: 1, name, workflow, parentId })
  const create = (project, actor = 1, fields = {}) => store.mutate({
    kind: 'create', actor, project, fields: { title: '不发送给通知的标题', ...fields },
  })
  const edit = (id, fields, actor = 1, events) => store.mutate({
    kind: 'edit', actor, project: 1, targets: [{ id, rev: store.getIssue(id).rev }], fields,
  }, undefined, events)
  const archive = (id) => store.mutate(archiveInput(id, store.getIssue(id).rev, 1))
  return { store, project, create, edit, archive, read: store.getIssue }
}

test('only project creation accepts a workflow; legacy rows remain absent and child projects choose independently', (t) => {
  const { store, project, create, edit, read } = setup(t)
  const before = store.snapshot()
  for (const bad of [null, '', 1, true, 'constructor', '__proto__', 'kanban ', 'other', ['scrum'], {}]) {
    assert.throws(() => project('无效', bad), { status: 400 })
  }
  assert.throws(() => store.mutate({ kind: 'project', actor: 2, name: '越权', workflow: 'scrum' }), { status: 403 })
  assert.deepEqual(store.snapshot(), before)
  const parent = project('父项目', 'kanban')
  const child = project('子项目', undefined, parent)
  const explicit = project('显式旧版', 'legacy')
  for (const projectId of [1, child, explicit]) {
    assert.ok(!('workflow' in store.getProjects().find((p) => p.id === projectId)))
    assert.ok(!('workflow' in read(create(projectId))))
  }
  const rename = { kind: 'rename', actor: 1, project: parent, name: '改名' }
  assert.throws(() => store.mutate({ ...rename, workflow: 'hybrid' }), { status: 400 })
  store.mutate(rename)
  assert.equal(store.getProjects().find((p) => p.id === parent).workflow, 'kanban')
  assert.throws(() => create(parent, 1, { workflow: 'legacy' }), { status: 400 })
  assert.throws(() => create(parent, 1, { state: 3 }), { status: 400 })
  const id = create(parent)
  const original = read(id)
  assert.equal(original.workflow, 'kanban')
  assert.equal(JSON.parse(store.db.prepare('SELECT extra FROM issues WHERE id=?').get(id).extra).workflow, 'kanban')
  assert.throws(() => edit(id, { title: '回滚', workflow: 'scrum' }), { status: 400 })
  assert.throws(() => store.mutate({ kind: 'edit', actor: 1, workflow: 'scrum',
    targets: [{ id, rev: 1 }], fields: { state: 3 } }), { status: 400 })
  for (const state of [null, '1', -1, 1.5, 7, 8]) assert.throws(() => edit(id, { state }), { status: 400 })
  assert.deepEqual(read(id), original)
})

test('acceptance at index 3 requires tester, reporter or admin; observers and invalid mixed batches cannot move', (t) => {
  const { store, project, create, edit, archive, read } = setup(t)
  for (const workflow of ['scrum', 'waterfall', 'hybrid', 'kanban']) {
    const pid = project(workflow, workflow)
    for (const actor of [1, 2, 6]) {
      const id = create(pid, 2)
      edit(id, { state: 2 }, 3)
      const fixed = read(id)
      assert.throws(() => edit(id, { state: 3 }, 3), { status: 403 })
      assert.throws(() => edit(id, { state: 4 }, 4), { status: 403 })
      assert.throws(() => edit(id, { state: 3 }, actor), { status: 400, message: /提交验证方案/ })
      assert.deepEqual(read(id), fixed)
      archive(id)
      assert.throws(() => edit(id, { state: 3 }, 3), { status: 403 })
      edit(id, { state: 3 }, actor)
      assert.equal(read(id).state, 3)
      assert.equal(read(id).history.at(-1).action, workflow === 'kanban' ? '将状态修改为 已发布' : '将状态修改为 关闭')
    }
  }
  const a = create(project('敏捷', 'scrum'))
  const b = create(project('看板', 'kanban'))
  archive(a)
  const before = [read(a), read(b)]
  const batch = (rev, state) => store.mutate({ kind: 'edit', actor: 1, project: 1, fields: { state },
    targets: [{ id: a, rev: before[0].rev }, { id: b, rev }] })
  assert.throws(() => batch(1, 3), { status: 403 })
  assert.throws(() => batch(1, 7), { status: 400 })
  assert.throws(() => batch(2, 6), { status: 409 })
  assert.deepEqual([read(a), read(b)], before)
  batch(1, 6)
  assert.equal(read(a).history.at(-1).action, '将状态修改为 已拒绝')
  assert.equal(read(b).history.at(-1).action, '将状态修改为 挂起')
})

test('new workflows recheck stale owners on open transitions without losing eligible assignments or legacy semantics', (t) => {
  const { store, project, create, edit, archive, read } = setup(t)
  const pid = project('瀑布', 'waterfall')
  const ids = Array.from({ length: 6 }, () => create(pid, 1, { owner: 2 }))
  for (const id of ids.slice(0, 5)) {
    archive(id)
    edit(id, { state: 3 })
  }
  edit(ids[0], { state: 7 })
  assert.equal(read(ids[0]).owner, 2)
  const members = store.getMembers()
  members[1].role = '观察员'
  store.set('members', members)
  edit(ids[1], { state: 5 })
  assert.equal(read(ids[1]).owner, 0)
  assert.match(read(ids[1]).history.at(-1).action, /已发布.*未分配/)
  assert.throws(() => edit(ids[2], { state: 1 }, 3), { status: 403 })
  edit(ids[2], { state: 1 }, 6)
  assert.equal(read(ids[2]).owner, 6)
  assert.equal(read(ids[2]).history.at(-1).assignedTo, 6)
  edit(ids[3], { owner: 6, state: 4 })
  assert.equal(read(ids[3]).owner, 6)
  assert.throws(() => edit(ids[4], { state: 4, owner: 2 }), { status: 400 })
  assert.equal(read(ids[4]).state, 3)
  edit(ids[5], { state: 2 })
  assert.equal(read(ids[5]).owner, 0)
  edit(ids[5], { state: 1 })
  assert.doesNotMatch(read(ids[5]).history.at(-1).action, /验证未通过/)
  assert.throws(() => edit(ids[5], { state: 0 }), { status: 403 })
})

test('Feishu renders staged numeric transitions with each issue workflow, without forwarding issue text', async (t) => {
  const { project, create, edit, archive } = setup(t)
  const kanban = project('看板', 'kanban')
  const scrum = project('敏捷', 'scrum')
  const events = []
  for (const [projectId, path] of [[1, [1, 2, 3]], [kanban, [6, 3, 4]], [scrum, [7, 5, 3]]]) {
    const id = create(projectId)
    archive(id)
    for (const state of path) edit(id, { state }, 1, events)
  }
  const sent = []
  const notifier = createFeishuNotifier(JSON.stringify([{
    projects: [1, kanban, scrum], webhook: 'https://open.feishu.cn/open-apis/bot/v2/hook/mock-only',
  }]), { request: async (_, { body }) => {
    sent.push(JSON.parse(body).content.text)
    return Response.json({ code: 0 })
  } })
  t.after(() => notifier.close())
  notifier.enqueue(events)
  await setImmediate()
  assert.equal(sent.length, 1)
  assert.match(sent[0], /状态：待验证 → 已关闭/)
  assert.match(sent[0], /状态：挂起 → 已发布/)
  assert.match(sent[0], /状态：已发布 → 重新打开/)
  assert.match(sent[0], /状态：已发布 → 关闭/)
  assert.doesNotMatch(sent[0], /undefined|不发送给通知的标题/)
})
