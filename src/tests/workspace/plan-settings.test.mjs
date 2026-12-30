import assert from 'node:assert/strict'
import test from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'

const details = {
  category: '普通测试', owner: 2, startDate: '', dueDate: '', actualEnd: '', summary: '', state: '未开始',
}
const fields = { code: 'TC-1', module: '登录', title: '用户名校验' }

function setup(t) {
  const store = fixtureStore()
  t.after(() => store.close())
  const members = store.getMembers()
  members[2].role = '观察员'
  members[3].projects = [2]
  store.set('members', members)
  const write = (input) => store.mutate({ kind: 'testPlan', actor: 1, project: 1, ...input })
  const plans = () => store.getProjects()[0].testPlans ?? []
  return { store, write, plans }
}

test('settings handle long names, update legacy plans explicitly and reject stale writes atomically', (t) => {
  const { plans, write } = setup(t)
  const name = '计'.repeat(256)
  const planId = write({ action: 'create', name, details })
  const legacy = write({ action: 'create', name: '旧版' })
  assert.deepEqual(plans(), [
    { id: planId, name, details, rev: 1, cases: [] },
    { id: legacy, name: '旧版', rev: 1, cases: [] },
  ])
  const updated = { ...details, category: '迭代测试', owner: 1, state: '已完成',
    startDate: '2028-02-29', dueDate: '2028-02-29', actualEnd: '2028-03-01', summary: '测'.repeat(2000) }
  const edit = { action: 'settings', name: '  归档  ', details: updated, planId, rev: 1 }
  assert.equal(write(edit), planId)
  const before = plans()
  assert.deepEqual(before[0], { id: planId, name: '归档', details: updated, rev: 2, cases: [] })
  for (const action of ['settings', 'copy', 'rename']) {
    assert.throws(() => write({ ...edit, action, name: '过期' }), { status: 409 })
  }
  assert.deepEqual(plans(), before)
  write({ action: 'rename', name: '新名称', planId, rev: 2 })
  assert.deepEqual(plans()[0].details, updated)
  write({ ...edit, name: '旧版', planId: legacy })
  assert.deepEqual(plans()[1].details, updated)
})

test('plan documents preserve line breaks, survive older clients, and can be copied or cleared explicitly', (t) => {
  const { plans, write } = setup(t)
  const body = '范围：登录和密保\n环境：移动端'
  const planId = write({ action: 'create', name: '正文', details: { ...details, body: ' ' + body + ' ' } })
  assert.equal(plans()[0].details.body, body)
  const update = { action: 'settings', planId, name: '正文', details: { ...details, summary: '已核对' } }
  write({ ...update, rev: 1 })
  assert.equal(plans()[0].details.body, body)
  write({ ...update, action: 'copy', name: '新一轮', rev: 2 })
  assert.deepEqual(plans()[1].details, { ...details, body })
  write({ ...update, rev: 2, details: { ...update.details, body: '' } })
  assert.deepEqual(plans()[0].details, update.details)
  assert.equal(plans()[1].details.body, body)
})

test('invalid details and owners, duplicate names and revoked roles cannot mutate plans', (t) => {
  const { store, plans, write } = setup(t)
  const planId = write({ action: 'create', name: '原计划', details })
  const before = plans()
  const edit = { action: 'settings', name: '编辑', planId, rev: 1, details }
  for (const patch of [
    { owner: 0 }, { owner: '2' }, { owner: 3 }, { owner: 4 }, { owner: 99 },
    { state: '已通过' }, { category: '无效' }, { summary: 123 }, { summary: '测'.repeat(2001) },
    { body: 123 }, { body: '测'.repeat(12001) },
    { startDate: '2027-02-29' }, { dueDate: '2027-1-01' }, { actualEnd: null }, { dueDate: undefined },
    { startDate: '2027-04-01', dueDate: '2027-03-31' }, { startDate: '2027-04-01', actualEnd: '2027-03-31' },
    { cases: [] },
  ]) {
    assert.throws(() => write({ ...edit, details: { ...details, ...patch } }), { status: 400 })
  }
  for (const action of ['create', 'copy', 'settings']) {
    const target = action === 'create' ? { action, name: '新建', details } : { ...edit, action }
    assert.throws(() => write({ ...target, name: '空'.repeat(257) }), { status: 400 })
    assert.throws(() => write({ ...target, name: '   ' }), { status: 400 })
    assert.throws(() => write({ ...target, details: null }), { status: 400 })
    assert.throws(() => write({ ...target, actor: 3 }), { status: 403 })
    assert.throws(() => write({ ...target, actor: 4 }), { status: 403 })
    if (action !== 'create') assert.throws(() => write({ ...target, details: undefined }), { status: 400 })
    if (action !== 'settings') assert.throws(() => write({ ...target, name: ' 原计划 ' }), { status: 400 })
  }
  const members = store.getMembers()
  members[1].projects = [2]
  store.set('members', members)
  assert.throws(() => write(edit), { status: 400 })
  assert.throws(() => write({ ...edit, action: 'copy' }), { status: 400 })
  assert.deepEqual(plans(), before)
})

test('only the first non-reset execution starts a plan; completion stays explicit and legacy plans stay unchanged', (t) => {
  const { plans, write } = setup(t)
  const planId = write({ action: 'create', name: '回归', details })
  write({ action: 'saveCase', planId, rev: 1, fields })
  const run = { action: 'execute', planId, caseId: 1, result: 0 }
  write({ ...run, rev: 2 })
  assert.equal(plans()[0].details.state, '未开始')
  write({ ...run, rev: 3, result: 1 })
  assert.equal(plans()[0].details.state, '进行中')
  write({ ...run, rev: 4 })
  assert.equal(plans()[0].details.state, '进行中')
  const edit = { action: 'settings', planId, name: '回归', details }
  write({ ...edit, rev: 5 })
  write({ ...run, rev: 6, result: 4 })
  assert.equal(plans()[0].details.state, '未开始')
  write({ ...edit, rev: 7, details: { ...details, state: '已完成' } })
  write({ ...run, rev: 8, result: 3 })
  assert.equal(plans()[0].details.state, '已完成')
  const legacy = write({ action: 'create', name: '旧计划' })
  write({ action: 'saveCase', planId: legacy, rev: 1, fields })
  write({ ...run, planId: legacy, rev: 2, result: 4 })
  assert.ok(!('details' in plans()[1]))
})

test('creation and copying avoid existing plan ids after a gap', (t) => {
  const { store, plans, write } = setup(t)
  const projects = store.getProjects()
  projects[0].testPlans = [{ id: 2, rev: 7, name: '原计划', cases: [] }]
  store.set('projects', projects)
  assert.equal(write({ action: 'create', name: '新增', details }), 3)
  assert.equal(write({ action: 'copy', planId: 2, rev: 7, name: '副本', details }), 4)
  assert.deepEqual(plans().map((plan) => plan.id), [2, 3, 4])
})

test('copy retains assignments and snapshots, starts fresh, and does not alter the source or its defects', (t) => {
  const { store, plans, write } = setup(t)
  const finished = { ...details, category: '发布测试', state: '已完成', summary: '未通过',
    startDate: '2027-03-01', dueDate: '2027-03-05', actualEnd: '2027-03-03' }
  const planId = write({ action: 'create', name: '首次', details: finished })
  const source = { ...fields, id: 12, version: 3, author: 1, updated: 42, notes: '', precondition: '',
    caseType: '功能测试', importance: 0, automated: false, maintainer: 2,
    steps: [{ description: '登录', expected: '进入首页' }] }
  const projects = store.getProjects()
  const frozen = { ...fields, id: 1, priority: 0, assignee: 2, source }
  const local = { ...fields, id: 2, code: 'LOCAL' }
  projects[0].testPlans[0].cases = [
    { ...frozen, result: 4, executor: 2, executed: 30,
      history: [{ result: 4, executor: 2, executed: 30, version: 3, stepResults: [{ result: 4, actual: '失败' }] }] },
    { ...local, result: 0, history: [{ result: 0, executor: 1, executed: 31 }] },
  ]
  store.set('projects', projects)
  const issue = write({ kind: 'create', fields: { title: '登录失败', testLink: { planId, caseId: 1 } } })
  const before = plans()[0]
  const defect = store.getIssue(issue)
  const copy = write({ action: 'copy', name: '复测', planId, rev: 1, details: finished })
  assert.notEqual(copy, planId)
  assert.deepEqual(plans(), [before, { id: copy, rev: 1, name: '复测',
    details: { ...finished, state: '未开始', summary: '', actualEnd: '' },
    cases: [{ ...frozen, result: 0 }, { ...local, result: 0 }],
  }])
  write({ action: 'execute', planId: copy, rev: 1, caseId: 1, result: 4 })
  assert.equal(plans()[1].details.state, '进行中')
  assert.deepEqual(plans()[0], before)
  assert.deepEqual(store.getIssue(issue), defect)
})
