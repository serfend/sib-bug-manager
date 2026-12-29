import assert from 'node:assert/strict'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { committedChange } from '../../api/sync/workspace-sync.mjs'

function setup(t) {
  const store = openStore(':memory:')
  t.after(store.close)
  store.set('projects', [{ id: 1, name: '甲' }, { id: 2, name: '乙' }])
  const admin = { id: 1, role: '项目管理员', name: '管理员' }
  const member = { id: 2, role: '开发工程师', projects: [1], name: '成员' }
  const grant = (role, projects = [1]) => store.set('members', [admin, { ...member, role, projects }])
  grant(member.role)
  const create = (actor, project = 1) => store.mutate({ kind: 'create', actor, project, fields: { title: '缺陷' } })
  const a = create(2), b = create(2), c = create(1), d = create(1, 2)
  const ref = (id) => ({ id, rev: store.getIssue(id).rev })
  const pair = (source, primary, action = 'merge') => ({
    actor: 1, project: 1, kind: 'duplicate', action, targets: [ref(source), ref(primary)],
  })
  return { store, a, b, c, d, grant, pair, ref }
}

test('both roles and project bindings are checked again, including on undo', (t) => {
  const { store, a, b, c, d, grant, pair } = setup(t)
  const attempt = (input, status) => assert.throws(() => store.mutate(input), { status })
  const input = { ...pair(a, b), actor: 2 }
  attempt({ ...pair(a, c), actor: 2 }, 403)
  attempt({ ...pair(c, a), actor: 2 }, 403)
  attempt(pair(a, d), 404)
  attempt({ ...input, project: 2 }, 404)
  attempt({ ...pair(a, d), actor: 2 }, 404)
  store.mutate(input)
  const undo = { ...pair(a, b, 'undo'), actor: 2 }
  grant('观察员')
  attempt(undo, 403)
  grant('测试工程师', [2])
  attempt(undo, 404)
  assert.equal(store.getIssue(a).duplicateOf, b)
  grant('测试工程师')
  store.mutate(undo)
  store.mutate({ ...pair(a, c), actor: 2 })
  assert.deepEqual(store.getIssue(c).duplicateSources, [a])
})

test('strict pair shape, stale revisions, ordinary field injection and partial writes leave no trace', (t) => {
  const { store, a, b, c, ref, pair } = setup(t)
  const before = store.snapshot()
  const base = pair(a, b)
  for (const targets of [null, [], [ref(a)], [ref(a), ref(b), ref(c)], [ref(a), ref(a)],
    [ref(a), null], [ref(a), { id: b }], [{ id: String(a), rev: 1 }, ref(b)], [ref(a), { ...ref(b), rev: 0 }]]) {
    assert.throws(() => store.mutate({ ...base, targets }), { status: 400 })
  }
  for (const patch of [{ project: undefined }, { action: 'edit' }, { fields: { state: 3 } }]) {
    assert.throws(() => store.mutate({ ...base, ...patch }), { status: 400 })
  }
  for (const fields of [{ duplicateOf: b }, { duplicateSources: [b] }]) {
    assert.throws(() => store.mutate({ kind: 'edit', actor: 1, targets: [ref(a)], fields }), { status: 400 })
  }
  for (const id of [a, b]) {
    const targets = base.targets.map((row) => row.id === id ? { id, rev: 2 } : row)
    assert.throws(() => store.mutate({ ...base, targets }), { status: 409 })
  }
  store.db.exec(`CREATE TRIGGER fail_primary BEFORE UPDATE ON issues WHEN NEW.id=${b}
    BEGIN SELECT RAISE(ABORT,'second row'); END`)
  assert.throws(() => store.mutate(base), /second row/)
  assert.deepEqual(store.snapshot(), before)
})

test('star groups reject cycles, chains, retargeting and wrong undo; both ids enter the journal', (t) => {
  const { store, a, b, c, pair } = setup(t)
  assert.deepEqual(committedChange(pair(a, b)), { issues: [a, b] })
  store.mutate(pair(a, b))
  const before = store.snapshot()
  for (const input of [pair(a, b), pair(b, a), pair(a, c), pair(c, a), pair(b, c), pair(a, c, 'undo'),
    pair(b, a, 'undo'), pair(c, b, 'undo')]) {
    assert.throws(() => store.mutate(input), { status: 409 })
  }
  assert.deepEqual(store.snapshot(), before)
  store.mutate(pair(c, b))
  assert.deepEqual(store.getIssue(b).duplicateSources, [a, c])
  store.mutate(pair(a, b, 'undo'))
  assert.deepEqual(store.getIssue(b).duplicateSources, [c])
  assert.equal(store.getIssue(c).duplicateOf, b)
  assert.ok(!('duplicateOf' in store.getIssue(a)))
  store.mutate(pair(c, b, 'undo'))
  assert.ok(!('duplicateSources' in store.getIssue(b)))
})
