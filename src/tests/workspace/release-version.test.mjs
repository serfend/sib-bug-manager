import assert from 'node:assert/strict'
import test from 'node:test'
import { versions } from '../../shared/workspace.mjs'
import { validVersionCatalog, versionsFor } from '../../shared/project-versions.mjs'
import { validSharedView } from '../../shared/view-schema.mjs'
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
  return { store, write, plans, sync, reader: members[1] }
}

test('project versions keep issue, plan and saved view IDs through renames and archival', async (t) => {
  const { store, write, sync, reader, plans } = setup(t)
  const { cursor } = await sync.read(reader)
  const add = { kind: 'version', action: 'save', name: ' v3.0-RC1 ', rev: 0 }
  const id = write(add)
  assert.equal(id, versions.length)
  const delta = await sync.read(reader, { cursor })
  assert.equal(delta.type, 'delta')
  assert.equal(delta.projects[0].versionCatalog.items[id].name, 'v3.0-RC1')
  const create = { kind: 'create', fields: { title: '登录失败', version: id } }
  assert.throws(() => write({ ...create, project: 2 }), { status: 400 })
  write({ kind: 'version', action: 'default', id, rev: 1 })
  const issue = write({ kind: 'create', fields: { title: '默认版本' } })
  assert.equal(store.getIssue(issue).version, id)
  const plan = { action: 'create', name: '回归', details: { ...details, targetVersion: id } }
  const planId = write(plan)
  write({ ...add, rev: 2, id, name: 'v3.0' })
  write({ kind: 'version', action: 'archive', id, rev: 3 })
  const [project, other] = store.getProjects()
  assert.ok(validVersionCatalog(project.versionCatalog))
  assert.equal(project.versionCatalog.defaultId, 0)
  assert.deepEqual(project.versionCatalog.items[id], { name: 'v3.0', archived: true })
  assert.equal(versionsFor(other.versionCatalog).items.length, versions.length)
  const view = { page: '缺陷管理', filters: { version: id }, mode: '列表', q: '', sort: 'updated',
    asc: false, hidden: [], compact: false, size: 10 }
  assert.ok(validSharedView(view, project))
  assert.ok(!validSharedView(view, other))
  assert.throws(() => write(create), /归档/)
  assert.throws(() => write({ ...plan, name: '新计划' }), /归档/)
  write({ ...plan, action: 'settings', name: '原计划', planId, rev: 1 })
  write({ kind: 'edit', targets: [store.getIssue(issue)], fields: { version: id, title: '旧缺陷' } })
  assert.equal(store.getIssue(issue).version, id)
  assert.equal(plans()[0].details.targetVersion, id)
  write({ kind: 'version', action: 'restore', id, rev: 4 })
  assert.equal(store.getIssue(write(create)).version, id)
})

test('only admins can update a current version catalog and at least one active version remains', (t) => {
  const { write } = setup(t)
  const add = { kind: 'version', action: 'save', rev: 0, name: 'v3' }
  assert.throws(() => write({ ...add, actor: 2 }), { status: 403 })
  for (const name of ['', 4, '  ', ' V2.5.0 ', 'V\n1', 'x'.repeat(49)])
    assert.throws(() => write({ ...add, name }), { status: 400 })
  write({ kind: 'version', action: 'archive', id: 0, rev: 0 })
  assert.throws(() => write(add), { status: 409 })
  assert.throws(() => write({ ...add, name: versions[0], rev: 1 }), /归档/)
  assert.throws(() => write({ kind: 'version', action: 'default', id: 0, rev: 1 }), /归档/)
  write({ kind: 'version', action: 'archive', id: 1, rev: 1 })
  assert.throws(() => write({ kind: 'version', action: 'archive', id: 2, rev: 2 }), /至少保留/)
})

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
