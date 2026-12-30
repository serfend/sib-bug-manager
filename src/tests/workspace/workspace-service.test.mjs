import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roles } from '../../shared/workspace.mjs'
import { projectTree } from '../../shared/project-tree.mjs'
import { isFounder } from '../../shared/permissions.mjs'
import { checkViewAccess } from '../../api/workspace/shared-views.mjs'
import { createWorkspaceService } from '../../api/workspace/workspace-service.mjs'
import { archiveInput } from '../fixtures/verification-plan.mjs'

// Deliberately no db, SQL, key/value API or store imports.
function fixture() {
  let state = {
    members: [
      { id: 1, name: '管理员', role: roles[0], projects: [] },
      { id: 2, name: '开发', role: roles[1], projects: [1] },
      { id: 3, name: '测试', role: roles[2], projects: [1, 2] },
      { id: 4, name: '产品', role: roles[3], projects: [2] },
    ],
    projects: [{ id: 1, name: '一组' }, { id: 2, name: '二组' }],
    issues: new Map(),
    seen: {},
  }
  const repository = {
    transaction(fn) {
      const before = structuredClone(state)
      try {
        return fn()
      } catch (error) {
        state = before
        throw error
      }
    },
    getMembers: () => structuredClone(state.members),
    saveMembers: (members) => { state.members = members },
    getProjects: () => structuredClone(state.projects),
    saveProjects: (projects) => { state.projects = projects },
    getSeen: (id) => state.seen[id],
    listSeen: () => ({ ...state.seen }),
    setSeen: (id, time) => { state.seen[id] = time },
    nextIssueId: () => state.issues.size + 1,
    getIssue: (id) => structuredClone(state.issues.get(id)),
    listIssues: () => structuredClone([...state.issues.values()].reverse()),
    saveIssue: (issue) => state.issues.set(issue.id, structuredClone(issue)),
  }
  let time = 100
  const { snapshot, mutate } = createWorkspaceService(repository, { now: () => ++time })
  const create = (project = 1, fields = {}) =>
    mutate({ actor: 1, kind: 'create', project, fields: { title: '示例', ...fields } })
  const edit = (actor, targets, fields) => mutate({ actor, kind: 'edit', targets, fields })
  return { snapshot, mutate, create, edit, getIssue: repository.getIssue }
}

test('workspace scopes members, projects, issues and seen times independently of storage', () => {
  const { create, snapshot, mutate } = fixture()
  const first = create()
  create(2)
  const [admin, dev, tester] = snapshot().members
  assert.deepEqual(snapshot(dev).seen, { 2: undefined })
  mutate({ actor: 1, kind: 'seen' })
  assert.equal(mutate({ actor: 2, kind: 'seen' }), undefined)
  const view = snapshot(dev)
  assert.equal(view.actor, 2)
  assert.deepEqual(view.projects, [{ id: 1, name: '一组' }])
  assert.deepEqual(view.members, [admin, dev, { ...tester, projects: [1] }])
  assert.deepEqual(view.issues.map((issue) => issue.id), [first])
  assert.deepEqual(view.seen, { 2: 104 })
  assert.deepEqual(snapshot().seen, { 1: 103, 2: 104 })
  assert.deepEqual(snapshot(admin).members[2].projects, [1, 2])
  assert.throws(() => mutate({ actor: 99, kind: 'seen' }), { status: 403, message: '成员不存在' })
  assert.throws(() => mutate({ actor: 2, kind: 'create', project: 2, fields: { title: '不可见' } }), {
    status: 403,
  })
})

test('only the signed-in founding admin gets the global project menu and can favorite it', () => {
  const owner = { id: 7, name: '建队人', role: roles[0] }
  const peer = { id: 3, name: '管理员', role: roles[0] }
  const service = createWorkspaceService({
    getMembers: () => [owner, peer], getProjects: () => [{ id: 1, name: '一组' }],
    getFounder: () => owner.id, getSeen: () => 0, listIssues: () => [],
  })
  assert.deepEqual(service.snapshot(owner).members.map(isFounder), [true, false])
  assert.deepEqual(service.snapshot(peer).members.map(isFounder), [false, false])
  const favorite = { project: 0, key: '项目关系', action: 'favorite', selected: true }
  checkViewAccess(owner, { ...favorite, actor: owner.id }, undefined, owner.id)
  assert.throws(() => checkViewAccess(peer, { ...favorite, actor: peer.id, founder: true }, undefined, owner.id),
    { status: 403 })
})

test('only admins manage projects and team members must join by invitation', () => {
  const { mutate, snapshot } = fixture()
  const project = { actor: 1, kind: 'project', name: ' 三组 ' }
  assert.throws(() => mutate({ ...project, actor: 2 }), { status: 403 })
  assert.throws(() => mutate({ ...project, kind: 'member', role: roles[1] }), {
    status: 403,
    message: '请使用邀请链接添加成员',
  })
  assert.equal(mutate(project), 3)
  assert.throws(() => mutate(project), { status: 400 })
  assert.equal(mutate({ actor: 1, kind: 'rename', project: 1, name: ' 新组 ' }), 3)
  assert.deepEqual(snapshot().projects.map((p) => p.name), ['新组', '二组', '三组'])
})

test('subprojects retain their own issues and do not grant access in either direction', () => {
  const { mutate, snapshot, create } = fixture()
  const [admin, parentOnly, both, childOnly] = snapshot().members
  const first = create(1)
  const second = create(2)
  const move = { kind: 'rename', actor: 1, project: 2, name: '二组', parentId: 1, baseParentId: null }
  assert.throws(() => mutate({ ...move, actor: both.id }), { status: 403 })
  mutate(move)
  assert.deepEqual(snapshot(both).projects, [
    { id: 1, name: '一组' }, { id: 2, name: '二组', parentId: 1 },
  ])
  assert.deepEqual(snapshot(parentOnly).projects, [{ id: 1, name: '一组' }])
  assert.deepEqual(snapshot(childOnly).projects, [{ id: 2, name: '二组' }])
  assert.deepEqual(snapshot(parentOnly).issues.map((i) => i.id), [first])
  assert.deepEqual(snapshot(childOnly).issues.map((i) => i.id), [second])
  assert.throws(() => mutate({ kind: 'create', actor: 2, project: 2, fields: { title: '越权' } }), { status: 403 })
  assert.throws(() => create(2, { owner: parentOnly.id }), { status: 400 })
  assert.equal(snapshot(admin).projects[1].parentId, 1)
})

test('moving a subtree is atomic, cycle-safe and compatible with name-only edits', () => {
  const { mutate, snapshot } = fixture()
  const add = { kind: 'project', actor: 1, parentId: 1, name: '子项目' }
  assert.throws(() => mutate({ ...add, actor: 2 }), { status: 403 })
  for (const parentId of [0, '1', 1.1, false, {}, 3]) {
    assert.throws(() => mutate({ ...add, parentId }), { status: 400 })
  }
  const child = mutate(add)
  const leaf = mutate({ ...add, parentId: child, name: '三级项目' })
  const before = snapshot()
  const rename = { kind: 'rename', actor: 1, project: 1, name: '新名称' }
  for (const parentId of [1, child, leaf, 99]) {
    assert.throws(() => mutate({ ...rename, parentId }), { status: 400 })
  }
  assert.deepEqual(snapshot(), before)
  const move = { ...rename, project: child, baseParentId: 1, parentId: 2 }
  mutate(move)
  assert.throws(() => mutate({ ...move, parentId: null }), { status: 409 })
  mutate({ ...rename, project: child, name: '已改名' })
  assert.deepEqual(projectTree(snapshot().projects).map(({ project, depth }) => [project.id, depth]),
    [[1, 0], [2, 0], [child, 1], [leaf, 2]])
  mutate({ ...move, name: '已改名', baseParentId: 2, parentId: null })
  assert.deepEqual(snapshot().projects.slice(2), [
    { id: child, name: '已改名' }, { id: leaf, name: '三级项目', parentId: child },
  ])
})

test('issue input rejects non-editable fields, invalid values and out-of-project owners', () => {
  const { create, edit, snapshot, getIssue } = fixture()
  for (const fields of [
    { title: ' ' }, { title: 'a'.repeat(121) }, { description: 'a'.repeat(5001) },
    { owner: 4 }, { tags: [-1] }, { priority: '1' }, { state: 1 }, { reporter: 2 },
  ]) assert.throws(() => create(1, fields), { status: 400 })
  assert.deepEqual(snapshot().issues, [])
  const issue = getIssue(create(1, { owner: 2, tags: [1, 0] }))
  assert.equal(issue.history[0].assignedTo, 2)
  assert.throws(() => edit(1, [issue], { title: '不保存', owner: 4 }), { status: 400 })
  assert.throws(() => edit(2, [issue], { rev: 4 }), { status: 400 })
  assert.throws(() => edit(2, Array(101).fill(issue), { priority: 0 }), { status: 400 })
  edit(2, [issue], { tags: [1, 0], owner: 2 })
  assert.deepEqual(getIssue(issue.id), issue)
})

test('transition history, sign-off, comments and watch have distinct revision and time rules', () => {
  const { create, getIssue, edit, mutate } = fixture()
  const id = create()
  const target = { id, rev: 1 }
  edit(3, [target], { state: 1 })
  assert.equal(getIssue(id).owner, 3)
  assert.deepEqual(getIssue(id).history.at(-1), {
    user: 3, time: 102, action: '将状态修改为 处理中，领取了缺陷', assignedTo: 3, fromState: 0, toState: 1,
  })
  assert.throws(() => edit(2, [target], { state: 2 }), { status: 409 })
  const move = (actor, state) => edit(actor, [getIssue(id)], { state })
  move(2, 2)
  assert.throws(() => move(2, 3), { status: 403 })
  mutate(archiveInput(id, getIssue(id).rev, 2))
  move(3, 3)
  move(1, 0)
  assert.match(getIssue(id).history.at(-1).action, /重新打开/)
  mutate({ actor: 2, kind: 'comment', targets: [target], text: ' 确认 ' })
  const commented = getIssue(id)
  assert.equal(commented.rev, 6)
  assert.deepEqual(commented.history.at(-1), { user: 2, time: 109, text: '确认' })
  assert.equal(commented.updated, 109)
  mutate({ actor: 2, kind: 'watch', targets: [target], watch: true })
  assert.deepEqual(getIssue(id), { ...commented, followers: [1, 2] })
})

test('handover records state, full assignment and note in one revision or rolls back', () => {
  const { create, getIssue, mutate } = fixture()
  const id = create(1, { owners: [1, 2] })
  const change = { kind: 'edit', actor: 1, targets: [{ id, rev: 1 }],
    fields: { state: 1, owners: [2, 3] }, flowNote: '  交由测试复现  ' }
  for (const flowNote of [3, '  ', 'x'.repeat(501)]) {
    assert.throws(() => mutate({ ...change, flowNote }), { status: 400 })
  }
  assert.throws(() => mutate({ ...change, fields: { priority: 0 } }), { status: 400 })
  assert.throws(() => mutate({ ...change, fields: { state: 3, owner: 3 } }), { status: 403 })
  assert.equal(getIssue(id).rev, 1)
  mutate(change)
  const current = getIssue(id)
  assert.equal(current.rev, 2)
  assert.equal(current.history.length, 2)
  assert.deepEqual(current.history[1].flowOwners, [2, 3])
  assert.equal(current.history[1].assignedTo, 3)
  assert.equal(current.history[1].toState, 1)
  assert.equal(current.history[1].flowNote, '交由测试复现')
  assert.throws(() => mutate(change), { status: 409 })
  assert.deepEqual(getIssue(id), current)
})

test('the entire batch rolls back on a late stale, inaccessible or invalid target', () => {
  const { create, edit, snapshot, getIssue } = fixture()
  const first = getIssue(create())
  const second = getIssue(create(2))
  const before = snapshot()
  const targets = [first, second]
  assert.throws(() => edit(2, targets, { priority: 0 }), { status: 404 })
  assert.throws(() => edit(1, targets, { owner: 2 }), { status: 400 })
  assert.throws(() => edit(1, [first, { ...second, rev: 0 }], { priority: 0 }), { status: 409 })
  assert.deepEqual(snapshot(), before)
  assert.equal(edit(1, targets, { owner: 3 }), undefined)
  assert.equal(getIssue(first.id).updated, getIssue(second.id).updated)
  assert.deepEqual(snapshot().issues.map((issue) => [issue.owner, issue.rev]), [[3, 2], [3, 2]])
})
