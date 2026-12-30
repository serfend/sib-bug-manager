import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fixtureStore } from '../fixtures/store.mjs'
import { openStore } from '../../api/store.mjs'
import { startSuspensionScheduler } from '../../api/notifications/suspension-scheduler.mjs'
import { advance, relevance } from '../../web/client/features/notifications/notifications.mjs'
import { suspensionState } from '../../shared/workspace.mjs'

const day = 86400000
const time = Date.UTC(2026, 0, 1, 12)

function setup(t, filename) {
  t.mock.method(Date, 'now', () => time)
  const store = fixtureStore(filename)
  t.after(store.close)
  const create = (owner = 0, project = 1) => store.mutate({
    kind: 'create', actor: 1, project, fields: { title: '等待配件', owner },
  })
  const edit = (id, fields, reminderDays, actor = 1) => store.mutate({
    kind: 'edit', actor, project: 1, targets: [{ id, rev: store.getIssue(id).rev }], fields, reminderDays,
  })
  return { store, create, edit, read: store.getIssue }
}

test('each suspension schedules independent 7/15/31 day reminders; no early or repeated delivery', t => {
  const { store, create, edit, read } = setup(t)
  for (const workflow of ['legacy', 'scrum', 'kanban', 'waterfall', 'hybrid']) {
    const project = store.mutate({ kind: 'project', name: workflow, workflow, actor: 1 })
    const id = create(0, project)
    const state = suspensionState(workflow)
    edit(id, { state })
    assert.deepEqual(read(id).suspension, { since: time, pending: [7, 15, 31], sent: [], next: time + 7 * day })
    for (const offset of [7, 15, 31]) {
      const due = time + offset * day
      assert.deepEqual(store.wakeSuspensions(due - 1), [])
      assert.deepEqual(store.wakeSuspensions(due), [id])
      assert.deepEqual(store.wakeSuspensions(due), [])
      assert.equal(read(id).state, state)
      assert.deepEqual(read(id).history.at(-1).wake, { day: offset, recipients: [1] })
    }
    assert.deepEqual(read(id).suspension.sent, [7, 15, 31])
    assert.equal(read(id).suspension.next, undefined)
  }
})

test('editing a schedule requires permission and preserves the original anchor; leaving cancels it', t => {
  const { store, create, edit, read } = setup(t)
  const id = create(2)
  assert.throws(() => edit(id, {}, [5]), { status: 400 })
  for (const invalid of [[7, 7], [2, 1], [0], [1.2], [3651], '7', [null], null, Array(9).fill(1)]) {
    assert.throws(() => edit(id, { state: 4 }, invalid), { status: 400 })
    assert.equal(read(id).state, 0)
  }
  edit(id, { state: 4 }, [1, 5])
  const users = store.getMembers()
  users[2].role = '观察员'
  store.set('members', users)
  assert.throws(() => edit(id, {}, [], 3), { status: 403 })
  assert.throws(() => store.mutate({ actor: 1, kind: 'edit', fields: {}, targets: [{ id, rev: 1 }], reminderDays: [] }),
    { status: 409 })
  Date.now.mock.mockImplementation(() => time + 2 * day)
  assert.deepEqual(store.wakeSuspensions(), [id])
  assert.throws(() => edit(id, {}, [1, 6]), { status: 400 })
  edit(id, {}, [9, 16])
  assert.deepEqual(read(id).suspension, { since: time, next: time + 9 * day, sent: [1], pending: [9, 16] })
  edit(id, {}, [])
  assert.deepEqual(store.wakeSuspensions(time + 20 * day), [])
  edit(id, {}, [10])
  edit(id, { state: 1 })
  assert.equal(read(id).suspension, undefined)
  assert.deepEqual(store.wakeSuspensions(time + 40 * day), [])
  edit(id, { state: 4 })
  assert.equal(read(id).suspension.next, time + 9 * day)
  assert.deepEqual(read(id).suspension.sent, [])
})

test('restart catches up missed dates for current owners and publishes one change, even to self', async t => {
  const root = mkdtempSync(join(tmpdir(), 'sib-wake-'))
  const file = join(root, 'team.sqlite')
  const { store, create, edit, read } = setup(t, file)
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const id = create(2)
  edit(id, { state: 4 })
  edit(id, { owners: [1, 3] })
  const before = read(id)
  const member = store.getMembers()[0]
  const prefs = { mode: 'direct', preview: true }
  const cursor = advance(null, store.snapshot(), member, prefs).cursor
  const reopened = openStore(file)
  try {
    Date.now.mock.mockImplementation(() => time + 16 * day)
    const broadcasts = []
    const stop = startSuspensionScheduler(reopened, change => broadcasts.push(change))
    await new Promise(resolve => setImmediate(resolve))
    await stop()
    assert.deepEqual(broadcasts, [{ issues: [id] }])
    assert.deepEqual(store.wakeSuspensions(), [])
    const item = reopened.getIssue(id)
    assert.equal(item.history.length, before.history.length + 2)
    assert.deepEqual(item.history.slice(-2).map(h => h.wake.day), [7, 15])
    const event = item.history.at(-1)
    assert.deepEqual(event.wake.recipients, [1, 3])
    assert.equal(relevance(item, event, member), 'wake')
    assert.equal(relevance(item, event, { id: 2 }), undefined)
    assert.ok(advance(cursor, reopened.snapshot(), member, prefs).message)
  } finally { reopened.close() }
})
