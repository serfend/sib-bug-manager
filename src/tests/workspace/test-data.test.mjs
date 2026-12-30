import assert from 'node:assert/strict'
import test from 'node:test'
import { testExample } from '../../shared/test-data.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

function setup(t) {
  const store = fixtureStore()
  t.after(store.close)
  const [actor] = store.getMembers()
  const preview = (data, project = 1) => store.testData(actor, { project, data }, undefined, false)
  const commit = (data, project = 1, revision = preview(data, project).revision) =>
    store.testData(actor, { project, data, revision }, undefined, true)
  return { store, actor, preview, commit, project: () => store.getProjects()[0] }
}

test('preview is read only, example is linked and repeat imports never append duplicate versions or approvals', t => {
  const { store, project, preview, commit } = setup(t)
  const data = structuredClone(testExample('baselines'))
  const row = data.items[0]
  row.decisions = row.items.map(({ id }) => ({ sourceId: id, user: 2, result: '通过', comment: '原意见', time: 1 }))
  row.completed = 2
  const planned = preview(data)
  assert.deepEqual([planned.library, planned.plans, planned.baselines], [4, 1, 1])
  assert.deepEqual(project(), { id: 1, name: 'A' })
  assert.deepEqual(commit(data, 1, planned.revision), planned)
  const current = project()
  const [baseline] = current.baselines
  const [plan] = current.testPlans
  assert.equal(baseline.planId, plan.id)
  assert.deepEqual(plan.cases.map(c => c.source), baseline.items)
  assert.equal(baseline.reviewer, 1)
  assert.equal(baseline.completed, undefined)
  assert.deepEqual(baseline.decisions, [])
  assert.equal(baseline.references[0].comment, '原意见')
  assert.equal(current.libraryRev, 4)
  assert.equal(preview(testExample('library')).reused, 4)
  assert.deepEqual(preview(data).skipped, [row.name])
  assert.throws(() => commit(data, 1, planned.revision), { status: 409 })
  assert.throws(() => store.mutate({ actor: 1, project: 1, kind: 'baseline', action: 'plan',
    baselineId: baseline.id, rev: 1, name: '绕过评审' }), { status: 400 })
  assert.deepEqual(project(), current)
})

test('plans round-trip manual and library cases, outcomes, notes and step evidence without trusting local IDs', t => {
  const { store, project, preview, commit } = setup(t)
  commit(testExample('baselines'))
  const plan = project().testPlans[0]
  plan.cases.push(testExample('plans').items[0].cases[0])
  plan.cases.at(-1).code = 'MANUAL'
  const item = plan.cases[0]
  item.result = 4
  item.history = [{ result: 4, executed: 909, executor: 3, note: '核对数量',
    stepResults: [{ result: 1, actual: '1' }, { result: 4, actual: '小计未更新' }] }]
  const data = { ...testExample('plans'), items: [plan] }
  const library = structuredClone(testExample('library'))
  library.items[0].title = '目标库不同的同编号用例'
  commit(library, 2)
  const summary = preview(data, 2)
  assert.deepEqual([summary.library, summary.reused, summary.runs, summary.warnings.length], [1, 3, 1, 1])
  commit(data, 2)
  const imported = store.getProjects()[1].testPlans[0]
  const [first] = imported.cases
  assert.equal(first.history[0].imported, true)
  assert.equal(first.executor, 1)
  assert.equal(first.executed, 909)
  assert.equal(first.history[0].note, '核对数量')
  assert.deepEqual(first.history[0].stepResults, item.history[0].stepResults)
  assert.equal(first.title, item.title)
  assert.notEqual(first.code, item.code)
  assert.equal(first.code, first.source.code)
  assert.equal(imported.cases.at(-1).source, undefined)
  const saved = store.libraryPage(store.getMembers()[0], { project: 2, page: 1, size: 20, q: '', module: '' })
  assert.equal(saved.items.find(i => i.code === item.code).title, library.items[0].title)
  assert.equal(saved.items.length, 5)
  assert.deepEqual(saved.items.find(i => i.code === first.code), first.source)
  assert.throws(() => store.libraryPage(store.getMembers()[0], { project: 2, revision: 4 }), { status: 409 })
})

test('invalid batches, late database failures and stale previews leave both stores untouched', t => {
  const { store, project, preview, commit } = setup(t)
  const data = structuredClone(testExample('library'))
  const { revision } = preview(data)
  data.items[3].steps[1].description = ''
  assert.throws(() => commit(data, 1, revision), /第 4 条.*步骤/)
  assert.throws(() => preview({ ...data, version: 2 }), { status: 400 })
  assert.throws(() => preview({ ...data, items: [null] }), { status: 400 })
  assert.throws(() => preview({ ...data, items: [data.items[0], data.items[0]] }), /重复/)
  const linked = testExample('baselines')
  store.db.exec(`CREATE TRIGGER reject_late BEFORE INSERT ON library_versions WHEN NEW.id=4
    BEGIN SELECT RAISE(ABORT,'failed'); END`)
  assert.throws(() => commit(linked), /failed/)
  assert.deepEqual(project(), { id: 1, name: 'A' })
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM library_versions').get().n, 0)
  store.db.exec('DROP TRIGGER reject_late')
  const old = preview(linked)
  commit({ ...data, items: data.items.slice(0, 1) })
  assert.throws(() => commit(linked, 1, old.revision), { status: 409 })
  assert.equal(project().libraryRev, 1)
  assert.equal(project().testPlans, undefined)
})

test('independent library and project permissions are rechecked on commit', t => {
  const { store } = setup(t)
  const members = store.getMembers()
  const user = members[1]
  user.projects = [1]
  store.set('members', members)
  const projects = store.getProjects()
  projects[0].libraryPolicy = { grants: { 2: 'read' }, rev: 1 }
  projects[1].libraryPolicy = { grants: { 2: 'maintain' }, rev: 1 }
  store.set('projects', projects)
  const run = (project, module, revision) => store.testData(user, { project, data: testExample(module), revision },
    undefined, !!revision)
  assert.throws(() => run(1, 'library'), { status: 403 })
  assert.throws(() => run(1, 'baselines'), { status: 403 })
  assert.equal(run(1, 'plans').plans, 1)
  assert.throws(() => run(2, 'baselines'), { status: 403 })
  assert.throws(() => run(2, 'plans'), { status: 403 })
  const before = run(2, 'library')
  assert.equal(before.library, 4)
  projects[1].libraryPolicy.grants[2] = 'read'
  store.set('projects', projects)
  assert.throws(() => run(2, 'library', before.revision), { status: 403 })
  user.rolePermissions = { testPlan: 'all', testLibrary: 'all' }
  store.set('members', members)
  projects[0].libraryPolicy.grants[2] = 'maintain'
  store.set('projects', projects)
  assert.equal(run(1, 'library').library, 4)
  assert.equal(run(1, 'plans').plans, 1)
  assert.throws(() => run(1, 'baselines'), { status: 403 })
})
