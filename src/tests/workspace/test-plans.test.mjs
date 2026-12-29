import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixtureStore } from '../fixtures/store.mjs'
import { openStore } from '../../api/store.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'

function setup(t) {
  const store = fixtureStore()
  t.after(() => store.close())
  const members = store.getMembers()
  members[1].projects = [1]
  members[2].role = '观察员'
  store.set('members', members)
  const sync = createWorkspaceSync(sqliteSyncSource(store))
  function write(change) {
    const input = { actor: 1, project: 1, kind: 'testPlan', ...change }
    const id = store.mutate(input)
    sync.record(committedChange(input, id))
    return id
  }
  const planId = write({ action: 'create', name: '项目计划' })
  const fields = { code: 'TC-1', title: '登录', module: '账号' }
  write({ action: 'saveCase', planId, rev: 1, fields })
  return { store, write, sync, member: members[1], planId, fields }
}

test('plan updates enforce membership, case identity, stale revisions and scoped metadata sync', async (t) => {
  const { store, write, sync, member, planId, fields } = setup(t)
  const execute = { action: 'execute', planId, rev: 2, caseId: 1, result: 2 }
  assert.throws(() => write({ ...execute, actor: 3 }), { status: 403 })
  assert.throws(() => write({ action: 'create', name: '越权', project: 2, actor: member.id }), { status: 403 })
  assert.throws(() => write({ ...execute, result: 5 }), { status: 400 })
  assert.throws(() => write({ ...execute, caseId: 2 }), { status: 400 })
  assert.throws(() => write({ action: 'saveCase', planId, rev: 2, fields: { ...fields, code: ' tc-1 ' } }),
    { status: 400 })
  const { cursor } = await sync.read(member)
  write({ action: 'create', name: '另一个计划', project: 2 })
  write({ ...execute, actor: member.id })
  assert.throws(() => write(execute), { status: 409 })
  const delta = await sync.read(member, { cursor })
  assert.equal(delta.type, 'delta')
  assert.equal(delta.projects.length, 1)
  const test = delta.projects[0].testPlans[0].cases[0]
  assert.equal(test.result, 2)
  assert.equal(test.executor, member.id)
  assert.ok(test.executed)
  assert.deepEqual(test.history, [{ result: 2, executor: member.id, executed: test.executed }])
})

test('failure, repeated failure, pass and reset append runs and sync without losing assignment', async (t) => {
  const { store, write, sync, member, planId, fields } = setup(t)
  let now = 100
  t.mock.method(Date, 'now', () => ++now)
  const { cursor } = await sync.read(member)
  const save = { action: 'saveCase', planId, caseId: 1 }
  const assigned = { ...fields, assignee: member.id, priority: 0 }
  write({ ...save, rev: 2, fields: assigned })
  const execute = { action: 'execute', planId, caseId: 1, result: 4, actor: member.id }
  write({ ...execute, rev: 3, note: '  失败原因  ' })
  write({ ...execute, rev: 4, actor: 1, note: '复测仍失败' })
  assert.throws(() => write({ ...execute, rev: 4 }), { status: 409 })
  assert.throws(() => write({ ...save, rev: 4, fields: { ...fields, assignee: null } }), { status: 409 })
  write({ ...execute, rev: 5, result: 1, note: '   ' })
  const passedAt = now
  const history = [
    { result: 4, executor: member.id, executed: 102, note: '失败原因' },
    { result: 4, executor: 1, executed: 103, note: '复测仍失败' },
    { result: 1, executor: member.id, executed: passedAt },
  ]
  // The old form sends only code, title and module, even after an execution.
  write({ ...save, rev: 6, fields: { ...fields, title: '登录复核' } })
  const edited = { ...assigned, id: 1, title: '登录复核' }
  const plan = () => store.getProjects()[0].testPlans[0]
  assert.deepEqual(plan().cases[0], { ...edited, result: 1, executor: member.id, executed: passedAt, history })
  write({ ...execute, rev: 7, result: 0, actor: 1, note: ' 重置 ' })
  history.push({ result: 0, executor: 1, executed: now, note: '重置' })
  assert.deepEqual(plan().cases[0], { ...edited, result: 0, history })
  assert.equal(plan().rev, 8)
  const delta = await sync.read(member, { cursor })
  assert.equal(delta.type, 'delta')
  assert.deepEqual(delta.projects[0].testPlans, [plan()])
  const revoked = await sync.read({ ...member, projects: [2] }, { cursor: delta.cursor })
  assert.equal(revoked.type, 'reset')
  assert.deepEqual(revoked.projects, [{ id: 2, name: 'B' }])
  write({ ...save, rev: 8, fields: { ...fields, priority: null } })
  assert.deepEqual(plan().cases[0], { ...fields, id: 1, assignee: member.id, result: 0, history })
  write({ ...save, rev: 9, fields: { ...fields, assignee: null, priority: 3 } })
  assert.deepEqual(plan().cases[0], { ...fields, id: 1, priority: 3, result: 0, history })
})

test('assignment checks current project access and role, even for a previously valid member', (t) => {
  const { store, write, member, planId, fields } = setup(t)
  const assigned = { ...fields, code: 'TC-2', assignee: member.id, priority: 2 }
  write({ action: 'saveCase', planId, rev: 2, fields: assigned })
  const save = { action: 'saveCase', planId, caseId: 2, rev: 3, fields: assigned }
  const execute = { action: 'execute', planId, caseId: 2, rev: 3, result: 1, actor: member.id }
  const before = store.getProjects()
  assert.deepEqual(before[0].testPlans[0].cases[1], { ...assigned, id: 2, result: 0 })
  for (const assignee of [0, '2', 3, 999]) {
    assert.throws(() => write({ ...save, fields: { ...assigned, assignee } }), { status: 400 })
  }
  const others = store.getMembers().filter((m) => m.id !== member.id)
  for (const replacement of [{ ...member, projects: [2] }, { ...member, role: '观察员' }, undefined]) {
    store.set('members', replacement ? [...others, replacement] : others)
    assert.throws(() => write(save), { status: 400 })
    assert.throws(() => write(execute), { status: 403 })
    assert.throws(() => write({ ...save, actor: member.id }), { status: 403 })
    assert.deepEqual(store.getProjects(), before)
  }
  write({ ...save, fields: { ...assigned, assignee: null } })
  assert.equal(store.getProjects()[0].testPlans[0].cases[1].assignee, undefined)
})

test('invalid case data and forged run fields fail without advancing the plan or sync cursor', async (t) => {
  const { store, write, sync, member, planId, fields } = setup(t)
  const target = { planId, rev: 2, caseId: 1 }
  const execute = { ...target, action: 'execute', result: 0 }
  const save = { ...target, action: 'saveCase' }
  const { cursor } = await sync.read(member)
  const before = store.getProjects()
  for (const priority of [-1, 4, 1.5, '0', false, []]) {
    assert.throws(() => write({ ...save, fields: { ...fields, priority } }), { status: 400 })
  }
  for (const note of [null, 2, false, {}, ['text'], ' ' + '字'.repeat(501)]) {
    assert.throws(() => write({ ...execute, note }), { status: 400 })
  }
  for (const spoof of [{ executor: member.id }, { executed: 1 }, { history: [] }, { legacy: true }]) {
    assert.throws(() => write({ ...execute, ...spoof }), { status: 400 })
    assert.throws(() => write({ ...save, fields: { ...fields, ...spoof } }), { status: 400 })
  }
  assert.deepEqual(store.getProjects(), before)
  assert.deepEqual(await sync.read(member, { cursor }), { type: 'delta', cursor })
  const text = '字'.repeat(500)
  write({ ...execute, result: 4, note: '  ' + text + '  ' })
  assert.equal(store.getProjects()[0].testPlans[0].cases[0].history[0].note, text)
})

test('a legacy last result becomes exactly one summary on first execution, including a direct reset', (t) => {
  const { store, write, planId, fields } = setup(t)
  const projects = store.getProjects()
  const cases = projects[0].testPlans[0].cases
  const legacy = { result: 4, executor: 99, executed: 123 }
  Object.assign(cases[0], legacy)
  cases.push({ ...fields, id: 2, code: 'TC-2', result: 4, executed: 123 })
  cases.push({ ...fields, id: 3, code: 'TC-3', ...legacy, result: 0 })
  store.set('projects', projects)
  t.mock.method(Date, 'now', () => 456)
  const execute = { action: 'execute', planId, caseId: 1, result: 1 }
  write({ ...execute, rev: 2, result: 0 })
  write({ ...execute, rev: 3 })
  write({ ...execute, rev: 4, caseId: 2 })
  write({ ...execute, rev: 5, caseId: 3 })
  const [first, incomplete, untested] = store.getProjects()[0].testPlans[0].cases
  const run = { result: 1, executor: 1, executed: 456 }
  assert.deepEqual(first.history, [{ ...legacy, legacy: true }, { ...run, result: 0 }, run])
  assert.deepEqual(incomplete.history, [run])
  assert.deepEqual(untested.history, [run])
})

test('SQLite restart and fresh sync preserve long execution histories without truncation', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-case-runs-'))
  const file = join(dir, 'test.sqlite')
  let store = fixtureStore(file)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const history = Array.from({ length: 1100 }, (_, i) => ({ result: 4, executor: 2, executed: i + 1 }))
  const item = { id: 1, code: 'T1', module: '', title: '复测', priority: 0, assignee: 2, history, ...history.at(-1) }
  const projects = store.getProjects()
  projects[0].testPlans = [{ id: 1, name: '执行计划', rev: 1102, cases: [item] }]
  store.set('projects', projects)
  store.mutate({ actor: 1, project: 1, kind: 'testPlan', action: 'execute', planId: 1, rev: 1102,
    caseId: 1, result: 1, note: '检查通过' })
  store.close()
  store = openStore(file)
  const member = store.getMembers()[1]
  const plan = store.snapshot(member).projects[0].testPlans[0]
  const last = { result: 1, executor: 1, executed: plan.cases[0].executed }
  assert.deepEqual(plan.cases[0], { ...item, ...last, history: [...history, { ...last, note: '检查通过' }] })
  const fresh = await createWorkspaceSync(sqliteSyncSource(store)).read(member)
  assert.deepEqual(fresh.projects[0].testPlans, [plan])
})

test('a defect links only to its own project and validates the merged date range on partial edits', (t) => {
  const { store, write, planId } = setup(t)
  const testLink = { planId, caseId: 1 }
  const fields = { title: '崩溃', testLink, severity: '严重', frequency: '偶现', startDate: '2024-02-29',
    dueDate: '2024-03-04', steps: '打开', cause: '缺少校验', solution: '补齐校验' }
  assert.throws(() => write({ kind: 'create', project: 2, fields }), { status: 400 })
  const id = write({ kind: 'create', fields })
  const edit = (fields) => write({ kind: 'edit', project: 2, targets: [{ id, rev: 1 }], fields })
  const initial = store.getIssue(id)
  assert.deepEqual(initial.testLink, testLink)
  for (const bad of [
    { testLink: { planId, caseId: 17 } }, { testLink: { planId, title: 'a' } }, { testLink: {} },
    { severity: '其它' }, { dueDate: '2024-02-28' }, { startDate: '2023-02-29' }, { steps: 'a'.repeat(2001) },
  ]) assert.throws(() => edit({ title: '回滚', ...bad }), { status: 400 })
  edit({ ...fields })
  assert.deepEqual(store.getIssue(id), initial)
  edit({ testLink: null, severity: '', startDate: '' })
  const updated = store.getIssue(id)
  for (const key of ['testLink', 'severity', 'startDate']) assert.ok(!(key in updated))
  assert.equal(updated.rev, 2)
  assert.equal(updated.solution, fields.solution)
  assert.equal(updated.frequency, fields.frequency)
})
