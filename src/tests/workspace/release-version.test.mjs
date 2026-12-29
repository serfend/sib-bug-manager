import assert from 'node:assert/strict'
import test from 'node:test'
import { versions } from '../../shared/workspace.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

const details = {
  category: '发布测试', owner: 1, state: '未开始', startDate: '', dueDate: '', actualEnd: '', summary: '',
}

function setup(t) {
  const store = fixtureStore()
  t.after(() => store.close())
  const members = store.getMembers()
  members[1].projects = [1]
  members[2].role = '观察员'
  members[3].projects = [2]
  store.set('members', members)
  const sync = createWorkspaceSync(sqliteSyncSource(store))
  function write(change) {
    const input = { actor: 1, kind: 'testPlan', project: 1, ...change }
    const id = store.mutate(input)
    sync.record(committedChange(input, id))
    return id
  }
  const plans = () => store.getProjects()[0].testPlans
  return { write, plans, sync, reader: members[1] }
}

test('SQLite sync keeps version zero, preserves it for older clients, and only clears it explicitly', async (t) => {
  const { write, plans, reader, sync } = setup(t)
  const planId = write({ action: 'create', name: '原计划' })
  const { cursor } = await sync.read(reader)
  const edit = { action: 'settings', name: '绑定', planId, rev: 1, actor: reader.id }
  write({ ...edit, details: { ...details, targetVersion: 0 } })
  write({ action: 'create', project: 2, name: '隔离', details: { ...details, targetVersion: 1 } })
  const delta = await sync.read(reader, { cursor })
  assert.equal(delta.type, 'delta')
  assert.equal(delta.projects.length, 1)
  assert.equal(delta.projects[0].testPlans[0].details.targetVersion, 0)
  assert.throws(() => write({ ...edit, details: { ...details, targetVersion: null } }), { status: 409 })
  write({ ...edit, rev: 2, details })
  assert.equal(plans()[0].details.targetVersion, 0)
  write({ ...edit, action: 'copy', name: '未指定', rev: 3, details })
  write({ ...edit, action: 'copy', name: '指定', rev: 3, details: { ...details, targetVersion: 2 } })
  assert.deepEqual(plans().map((p) => p.details.targetVersion), [0, undefined, 2])
  write({ ...edit, rev: 3, details: { ...details, targetVersion: null } })
  assert.deepEqual(plans()[0].details, details)
})

test('invalid version values, observers and nonmembers never change a plan or its revision', (t) => {
  const { write, plans } = setup(t)
  const planId = write({ action: 'create', name: '发布', details: { ...details, targetVersion: 1 } })
  const before = plans()
  for (const action of ['create', 'settings', 'copy']) {
    const input = { action, name: '修改', ...(action !== 'create' && { planId, rev: 1 }) }
    for (const targetVersion of [-1, 0.5, versions.length, '0', false, {}, [], NaN]) {
      assert.throws(() => write({ ...input, details: { ...details, targetVersion } }), { status: 400 })
    }
    for (const actor of [3, 4]) {
      assert.throws(() => write({ ...input, actor, details: { ...details, targetVersion: 0 } }), { status: 403 })
    }
  }
  assert.deepEqual(plans(), before)
})
