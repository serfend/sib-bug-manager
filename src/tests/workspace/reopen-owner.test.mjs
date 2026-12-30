import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { roles } from '../../shared/workspace.mjs'
import { archiveInput } from '../fixtures/verification-plan.mjs'

function fixture(t) {
  const store = openStore(':memory:')
  t.after(store.close)
  const { getIssue, mutate, set } = store
  const accounts = sqliteAccounts(store)
  set('projects', [{ id: 1, name: '一组' }, { id: 2, name: '二组' }])
  set('members', [
    { id: 1, name: '管理员', role: roles[0], projects: [] },
    { id: 2, name: '开发', role: roles[1], projects: [1, 2] },
    { id: 3, name: '测试', role: roles[2], projects: [1, 2] },
  ])
  const revoke = () => accounts.changeMember('', () => ({ id: 2, role: roles[1], projects: [2] }))
  const edit = (actor, targets, fields) => mutate({ actor, kind: 'edit', targets, fields })
  function closed(project = 1, owner = 2) {
    const id = mutate({ actor: 1, kind: 'create', project, fields: { title: '示例', owner } })
    edit(owner, [getIssue(id)], { state: 1 })
    edit(owner, [getIssue(id)], { state: 2 })
    mutate(archiveInput(id, getIssue(id).rev, owner))
    edit(3, [getIssue(id)], { state: 3 })
    return getIssue(id)
  }
  return { closed, revoke, edit, getIssue, saveIssue: store.saveIssue }
}

test('reopening releases a former project owner without rewriting closed issues or earlier events', (t) => {
  const { closed, revoke, edit, getIssue } = fixture(t)
  const issue = closed()
  const other = closed()
  revoke()
  assert.deepEqual(getIssue(issue.id), issue)
  edit(1, [issue], { state: 0 })
  const reopened = getIssue(issue.id)
  assert.deepEqual(getIssue(other.id), other)
  assert.equal(reopened.owner, 0)
  assert.equal(reopened.state, 0)
  assert.equal(reopened.rev, issue.rev + 1)
  assert.deepEqual(reopened.history.slice(0, -1), issue.history)
  const event = reopened.history.at(-1)
  assert.match(event.action, /重新打开/)
  assert.match(event.action, /负责人.*未分配/)
  assert.equal(event.assignedTo, undefined)
  assert.deepEqual([event.fromState, event.toState], [3, 0])

  edit(3, [reopened], { state: 1 })
  const claimed = getIssue(issue.id)
  assert.equal(claimed.owner, 3)
  assert.equal(claimed.history.at(-1).assignedTo, 3)
  assert.match(claimed.history.at(-1).action, /领取了缺陷/)
})

test('reopening preserves each eligible co-owner without notifying them as a new assignment', (t) => {
  const { closed, revoke, edit, getIssue } = fixture(t)
  const issue = closed()
  edit(1, [issue], { owners: [2, 3, 1] })
  revoke()
  edit(1, [getIssue(issue.id)], { state: 0 })
  const reopened = getIssue(issue.id)
  assert.equal(reopened.owner, 3)
  assert.deepEqual(reopened.owners, [3, 1])
  assert.equal(reopened.history.at(-1).assignedTo, undefined)
})

test('reopening and starting preserve eligible owners, including admins without explicit projects', (t) => {
  const { closed, revoke, edit, getIssue } = fixture(t)
  const targets = [closed(2), closed(1, 1)]
  revoke()
  for (const state of [0, 1]) {
    edit(3, targets.map(({ id }) => getIssue(id)), { state })
    for (const { id, owner } of targets) {
      const issue = getIssue(id)
      assert.equal(issue.owner, owner)
      assert.doesNotMatch(issue.history.at(-1).action, /负责人|领取/)
    }
  }
})

test('an explicit eligible replacement wins in either field order; revoked assignments remain invalid', (t) => {
  const { closed, revoke, edit, getIssue } = fixture(t)
  const first = closed()
  const second = closed()
  revoke()
  assert.throws(() => edit(1, [first], { state: 0, owner: 2 }), { status: 400 })
  assert.deepEqual(getIssue(first.id), first)
  edit(1, [first], { state: 0, owner: 3 })
  edit(3, [second], { owner: 1, state: 0 })
  for (const [target, owner] of [[first, 3], [second, 1]]) {
    const issue = getIssue(target.id)
    assert.equal(issue.owner, owner)
    assert.equal(issue.history.at(-1).assignedTo, owner)
    assert.doesNotMatch(issue.history.at(-1).action, /未分配/)
  }
})

test('starting a legacy pending issue with a revoked owner claims it for the actor', (t) => {
  const { closed, revoke, edit, getIssue, saveIssue } = fixture(t)
  const issue = closed()
  revoke()
  // Simulate an earlier client that reopened the issue without releasing the former owner.
  saveIssue({ ...issue, state: 0 })
  const pending = getIssue(issue.id)
  assert.throws(() => edit(2, [pending], { state: 1 }), { status: 404 })
  edit(3, [pending], { state: 1 })
  const started = getIssue(issue.id)
  assert.equal(started.owner, 3)
  const event = started.history.at(-1)
  assert.deepEqual([event.fromState, event.toState, event.assignedTo], [0, 1, 3])
  assert.match(event.action, /领取了缺陷/)
})

test('batch reopen rolls back releases and events on conflict, then checks each project separately', (t) => {
  const { closed, revoke, edit, getIssue } = fixture(t)
  const first = closed()
  const second = closed(2)
  revoke()
  assert.throws(() => edit(1, [first, { ...second, rev: 1 }], { state: 0 }), { status: 409 })
  assert.deepEqual(getIssue(first.id), first)
  assert.deepEqual(getIssue(second.id), second)
  edit(1, [first, second], { state: 0 })
  assert.equal(getIssue(first.id).owner, 0)
  assert.equal(getIssue(second.id).owner, 2)
})
