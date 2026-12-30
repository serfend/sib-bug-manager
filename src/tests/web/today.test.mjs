import test from 'node:test'
import assert from 'node:assert/strict'
import { localDay, personalWork, taskPage } from '../../web/client/features/today/tasks.mjs'

const today = '2026-01-01'
const user = { id: 1, role: '测试工程师', projects: [1, 2] }
const projects = [{ id: 1, name: '甲' }, { id: 2, name: '乙', workflow: 'scrum' }]
const all = { project: 0, category: 'all', risk: 'all', query: '', page: 1 }
const issue = (id, fields = {}) => ({
  id, project: 1, title: '缺陷 ' + id, owner: 1, reporter: 2, state: 0, priority: 2, ...fields,
})
const item = { id: 7, code: 'TC-7', title: '登录', assignee: 1, result: 0 }
const plan = { id: 4, name: '冒烟', cases: [item] }
const baseline = { id: 9, name: '冬季基线', planName: '冒烟', reviewer: 1, decisions: [], items: [item] }

test('project read-only limits keep visible projects but remove tasks that cannot be acted on', () => {
  const member = { ...user, readOnly: { 1: 'issues', 2: 'tests' } }
  const data = projects.map((p) => ({ ...p, testPlans: [plan], baselines: [baseline] }))
  const work = personalWork(member, data, [issue(1), issue(2, { project: 2 })], today)
  assert.deepEqual(work.projects, data)
  assert.deepEqual(work.tasks.map((t) => [t.project.id, t.category]), [[2, 'owned'], [1, 'test'], [1, 'review']])
})

test('a secondary owner sees the work once and verification lists all owners', () => {
  const shared = issue(1, { owner: 3, owners: [3, 1] })
  const { tasks } = personalWork(user, projects, [shared, { ...shared, id: 2, state: 2 }], today)
  assert.deepEqual(tasks.map(({ category, contacts }) => [category, contacts]), [
    ['owned', [2]], ['verify', [3, 1]],
  ])
})

test('verification needs both a direct relationship and acceptance rights, and supersedes ownership', () => {
  const fixed = (id, fields) => issue(id, { owner: 3, state: 2, ...fields })
  const rows = [
    fixed(1, { reporter: 1 }), fixed(2, { tester: 1 }), fixed(3, { owner: 1 }),
    fixed(4, { owner: 1, reporter: 1, tester: 1 }), fixed(5, { followers: [1] }), fixed(6),
    issue(7, { owner: 2, tester: 1, reporter: 1 }), issue(8, { state: 3 }),
  ]
  const work = (role) => personalWork({ ...user, role }, projects, rows, today)
    .tasks.map((task) => [task.target.id, task.category])
  for (const role of ['项目管理员', '测试工程师'])
    assert.deepEqual(work(role), [[1, 'verify'], [2, 'verify'], [3, 'verify'], [4, 'verify']])
  for (const role of ['开发工程师', '产品经理'])
    assert.deepEqual(work(role), [[1, 'verify'], [3, 'owned'], [4, 'verify']])
  assert.deepEqual(work('观察员'), [])
})

test('project workflows keep distinct labels and local completion states, with one target per issue', () => {
  const a = issue(1, { state: 2, workflow: 'kanban' })
  const rows = [a, a, issue(2, { state: 3, workflow: 'kanban' }), issue(3, { project: 2, state: 5 }),
    issue(4, { project: 2, state: 3 }), issue(5, { state: 2, planVersion: 1 })]
  const { tasks } = personalWork(user, projects, rows, today)
  assert.deepEqual(tasks.map((t) => [t.target, t.detail]), [
    [{ kind: 'issue', id: 1 }, '已修复 · 待提交方案'], [{ kind: 'issue', id: 3 }, '已发布'],
    [{ kind: 'issue', id: 5 }, '待验证'],
  ])
})

test('plan deadlines cover only assigned untested cases, not completed plans or baselines', () => {
  const active = { ...plan, details: { state: '进行中', dueDate: '2025-12-30' }, cases: [
    item, { ...item, id: 8, assignee: 2 }, { ...item, id: 9, assignee: null },
    ...[1, 2, 3, 4].map((result) => ({ ...item, result, id: result })),
  ] }
  const testPlans = [active, { ...plan, id: 5 }, { ...plan, id: 6, details: { state: '已完成' } }]
  const baselines = [
    { ...baseline, decisions: [{ sourceId: 7 }] }, { ...baseline, id: 10, completed: 0 },
    { ...baseline, id: 11, reviewer: 2 },
  ]
  const { tasks } = personalWork(user, [
    { ...projects[0], testPlans, baselines }, { ...projects[1], testPlans: [plan], baselines: [baseline] },
  ], [], today)
  assert.deepEqual(tasks.map(({ target, days }) => [target, days]), [
    [{ kind: 'plan', project: 1, plan: 4, caseId: 7 }, -2],
    [{ kind: 'plan', project: 1, plan: 5, caseId: 7 }, null],
    [{ kind: 'baseline', project: 1, baseline: 9 }, null],
    [{ kind: 'plan', project: 2, plan: 4, caseId: 7 }, null],
    [{ kind: 'baseline', project: 2, baseline: 9 }, null],
  ])
  assert.equal(tasks[2].code, '已评 1/1')
  assert.equal(new Set(tasks.map((t) => t.key)).size, tasks.length)
})

test('recomputing from the latest snapshot removes finished and revoked tasks, even with stale rows', () => {
  const current = { ...projects[1], testPlans: [plan], baselines: [baseline] }
  const rows = [issue(1, { project: 2 }), issue(2, { project: 3 })]
  const work = (member) => personalWork(member, [current], rows, today)
  assert.equal(work(user).tasks.length, 3)
  assert.equal(work({ ...user, projects: [], workspace: true }).tasks.length, 3)
  assert.deepEqual(work({ ...user, projects: [1] }), { projects: [], tasks: [] })
  assert.equal(work({ ...user, role: '观察员' }).tasks.length, 0)
  const finished = { ...current, testPlans: [{ ...plan, cases: [{ ...item, result: 1 }] }],
    baselines: [{ ...baseline, completed: 123 }] }
  assert.deepEqual(personalWork(user, [finished], [{ ...rows[0], state: 3 }], today).tasks, [])
})

test('deadlines follow local midnight across years, then priority; blank and invalid dates stay undated', () => {
  const midnight = new Date(2026, 0, 1)
  assert.equal(localDay(midnight), today)
  assert.equal(localDay(new Date(+midnight - 1)), '2025-12-31')
  const rows = [
    issue(1, { priority: 0 }), issue(2, { dueDate: today }), issue(3, { dueDate: '2025-12-31' }),
    issue(4, { dueDate: '2025-12-30', priority: 3 }), issue(5, { dueDate: today, priority: 1 }),
    issue(6, { dueDate: '2026-01-02' }), issue(7, { dueDate: '' }), issue(8, { dueDate: '2025-02-29' }),
  ]
  const { tasks } = personalWork(user, projects, rows, localDay(midnight))
  assert.deepEqual(tasks.map((t) => [t.target.id, t.days]),
    [[4, -2], [3, -1], [5, 0], [2, 0], [6, 1], [1, null], [7, null], [8, null]])
  assert.deepEqual(taskPage(tasks, all).risks, { overdue: 2, today: 2 })
  const tomorrow = personalWork(user, projects, rows, '2026-01-02')
  assert.deepEqual(taskPage(tomorrow.tasks, all).risks, { overdue: 4, today: 1 })
})

test('project, category, deadline and search compose without counting other projects', () => {
  const { tasks } = personalWork(user, [{ ...projects[0], testPlans: [plan] }, projects[1]], [
    issue(1, { project: 2, dueDate: today }), issue(2, { dueDate: today }), issue(3, { state: 2, dueDate: today }),
    issue(4, { dueDate: '2025-07-05' }),
  ], today)
  const page = taskPage(tasks, { ...all, project: 1, category: 'owned', risk: 'today' })
  assert.deepEqual(page.counts, { all: 2, owned: 1, verify: 1, test: 0, review: 0 })
  assert.deepEqual(page.risks, { overdue: 1, today: 1 })
  assert.deepEqual(page.items.map((t) => t.key), ['SIB-2'])
  assert.equal(taskPage(tasks, { ...all, query: ' tc-7 ' }).total, 1)
  assert.equal(taskPage(tasks, { ...all, query: '乙', risk: 'overdue' }).total, 0)
})

test('a large inbox has bounded pages and clamps the current page when a snapshot shrinks', () => {
  const rows = Array.from({ length: 4096 }, (_, index) => issue(index + 1))
  const { tasks } = personalWork(user, projects, rows, today)
  const first = taskPage(tasks, all)
  assert.equal(first.total, 4096)
  assert.equal(first.items.length, 40)
  const last = taskPage(tasks, { ...all, page: first.pages })
  assert.equal(last.items.length, 16)
  assert.equal(last.items.at(-1).target.id, 4096)
  const remaining = taskPage(tasks.slice(0, 1), { ...all, page: last.page })
  assert.equal(remaining.page, 1)
  assert.equal(remaining.items[0].target.id, 1)
})

test('returning to an assignment finds its new filtered page or keeps the remaining work when done', () => {
  const cases = Array.from({ length: 41 }, (_, i) => ({ ...item, id: i + 1, priority: 2 }))
  const work = (cases) => personalWork(user, [
    { ...projects[0], testPlans: [{ ...plan, cases, details: { dueDate: today } }] },
    { ...projects[1], testPlans: [{ ...plan, cases, details: { dueDate: today } }] },
  ], [issue(1, { dueDate: today })], today).tasks
  const saved = { ...all, project: 2, category: 'test', query: '登录', risk: 'today', page: 2 }
  const key = taskPage(work(cases), saved).items[0].key
  const moved = taskPage(work([...cases.slice(0, 40), { ...cases[40], priority: 0 }]), saved, key)
  assert.equal(moved.page, 1)
  assert.equal(moved.items[0].key, key)
  const done = taskPage(work([...cases.slice(0, 40), { ...cases[40], result: 1 }]), saved, key)
  assert.equal(done.page, 1)
  assert.equal(done.total, 40)
  assert.ok(done.items.every((t) => t.project.id === 2 && t.category === 'test' && t.key !== key))
})
