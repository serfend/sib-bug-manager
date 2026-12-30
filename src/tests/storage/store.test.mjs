import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixtureStore } from '../fixtures/store.mjs'
import { archiveInput } from '../fixtures/verification-plan.mjs'

function workspace(t) {
  const db = fixtureStore()
  t.after(() => db.close())
  const create = (fields = {}) =>
    db.mutate({ kind: 'create', fields: { title: '测试用例', ...fields }, actor: 8, project: 1 })
  const find = (id) => db.snapshot().issues.find((i) => i.id === id)
  const edit = (actor, targets, fields) => db.mutate({ actor, targets, fields, kind: 'edit' })
  return { db, create, find, edit }
}

test('unassigned work, review, rejection, sign-off and reopening', (t) => {
  const { db, create, edit, find } = workspace(t)
  const id = create()
  const move = (actor, state) => edit(actor, [find(id)], { state })
  assert.throws(() => move(2, 2), { status: 403 })
  assert.throws(() => move(2, 1), { status: 403 })
  move(6, 1)
  assert.equal(find(id).owner, 6)
  assert.throws(() => edit(2, [find(id)], { owner: 0 }), { status: 403 })
  assert.throws(() => edit(6, [find(id)], { owner: 0 }), { status: 400 })
  move(2, 2)
  assert.throws(() => move(2, 3), { status: 403 })
  move(6, 1)
  move(2, 2)
  assert.throws(() => move(8, 3), { status: 400, message: /提交验证方案/ })
  db.mutate(archiveInput(id, find(id).rev, 2))
  move(8, 3)
  move(1, 0)
  assert.equal(find(id).state, 0)
  assert.equal(find(id).history.length, 8)
})

test('a stale batch rolls back, while independent comments can append', (t) => {
  const { db, create, find, edit } = workspace(t)
  const a = create(),
    b = create()
  const targets = [find(a), find(b)]
  edit(2, [targets[1]], { priority: 0 })
  assert.throws(() => edit(3, targets, { owner: 3 }), { status: 403 })
  assert.throws(() => edit(8, targets, { owner: 3 }), { status: 409 })
  assert.deepEqual(find(a), targets[0])
  assert.equal(find(b).priority, 0)
  for (const actor of [2, 3]) db.mutate({ kind: 'comment', actor, targets: [targets[1]], text: '收到' })
  assert.equal(find(b).history.length, 4)
  assert.equal(find(b).rev, 2)
})

test('validation, workspace membership and projects', (t) => {
  const { db, create, find, edit } = workspace(t)
  assert.throws(() => create({ title: '  ' }), { status: 400 })
  assert.throws(() => create({ owner: 9999 }), { status: 400 })
  assert.throws(() => create({ priority: 4 }), { status: 400 })
  assert.throws(() => create({ state: 3 }), { status: 400 })
  const id = create()
  assert.throws(() => edit(1, [find(id)], { reporter: 3 }), { status: 400 })
  assert.throws(() => db.mutate({ actor: 2, kind: 'project', name: 'Test' }), { status: 403 })
  const project = db.mutate({ actor: 1, kind: 'project', name: 'Test' })
  assert.throws(() => db.mutate({ actor: 1, kind: 'member', name: '小赵' }), { status: 403 })
  const owner = 1
  const issue = db.mutate({ actor: owner, project, kind: 'create', fields: { title: '新项目' } })
  assert.equal(find(issue).project, project)
  assert.equal(find(issue).reporter, owner)
  db.mutate({ kind: 'watch', targets: [{ id }], actor: owner, watch: true })
  assert.ok(find(id).followers.includes(owner))
  db.mutate({ kind: 'seen', actor: owner })
  assert.ok(db.snapshot().seen[owner] > 0)
})
