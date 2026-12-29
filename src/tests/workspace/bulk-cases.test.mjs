import assert from 'node:assert/strict'
import test from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'

function setup(t, count = 4) {
  const store = fixtureStore()
  t.after(() => store.close())
  const members = store.getMembers()
  members[2].role = '观察员'
  members[3].projects = [2]
  store.set('members', members)
  const projects = store.getProjects()
  const cases = Array.from({ length: count }, (_, i) => ({
    id: i + 1, code: 'TC-' + (i + 1), title: '用户登录', module: '账号', result: 0, assignee: 2, priority: 1,
  }))
  const details = { category: '普通测试', owner: 1, startDate: '', dueDate: '', state: '未开始', actualEnd: '', summary: '' }
  projects[0].testPlans = [{ id: 1, name: '批量回归', rev: 1, cases, details }]
  store.set('projects', projects)
  const read = () => store.getProjects()[0].testPlans[0]
  const bulk = (patch, options) => store.mutate({
    kind: 'testPlan', action: 'bulk', actor: 1, project: 1, planId: 1, rev: read().rev, caseIds: [1, 2], patch, ...options,
  })
  return { store, read, bulk }
}

test('assignment and priority patches preserve untouched values, results and plan lifecycle', (t) => {
  const { read, bulk } = setup(t)
  const original = read()
  assert.equal(bulk({ assignee: 5, priority: 0 }, { caseIds: [4, 2] }), 1)
  assert.deepEqual(read(), {
    ...original, rev: 2, cases: original.cases.map((c) => c.id % 2 ? c : { ...c, assignee: 5, priority: 0 }),
  })
  bulk({ assignee: null }, { caseIds: [4] })
  assert.equal(read().cases[3].priority, 0)
  assert.ok(!('assignee' in read().cases[3]))
  bulk({ priority: null }, { caseIds: [2] })
  assert.equal(read().cases[1].assignee, 5)
  assert.ok(!('priority' in read().cases[1]))
  assert.equal(read().details.state, '未开始')
})

test('mixed frozen versions and legacy results keep evidence when retried and reset as a batch', (t) => {
  const { store, read, bulk } = setup(t)
  const projects = store.getProjects()
  const [first, second, third] = projects[0].testPlans[0].cases
  for (const item of [first, second]) {
    item.source = {
      code: item.code, title: item.title, module: item.module, id: item.id + 20, version: item.id + 1,
      author: 1, updated: 10, caseType: '功能测试', importance: 0, automated: false, maintainer: 1,
      steps: [{ description: '登录', expected: '首页' }], precondition: '', notes: '',
    }
  }
  const run = { executor: 5, executed: 20, result: 4 }
  const evidence = { ...run, version: 2, note: '第一次失败', stepResults: [{ result: 4, actual: '超时' }] }
  Object.assign(first, run, { history: [evidence] })
  Object.assign(third, run)
  projects[0].testPlans[0].details.state = '进行中'
  store.set('projects', projects)
  const before = read()
  const target = { caseIds: [3, 1, 2], actor: 2 }
  let time = 100
  t.mock.method(Date, 'now', () => time)
  bulk({ assignee: 1, priority: 0, result: 4, note: '  人工复核  ' }, target)
  const failed = read()
  assert.equal(failed.rev, 2)
  assert.deepEqual(failed.cases[0].history[0], evidence)
  assert.deepEqual(failed.cases[2].history[0], { ...run, legacy: true })
  assert.throws(() => bulk({ result: 4 }, { ...target, rev: 1 }), { status: 409 })
  assert.deepEqual(read(), failed)
  time = 200
  bulk({ result: 4 }, target)
  time = 300
  bulk({ result: 0, note: '重新规划' }, target)
  const after = read()
  assert.equal(after.rev, 4)
  for (const [i, item] of after.cases.slice(0, 3).entries()) {
    const version = i < 2 ? { version: i + 2 } : {}
    assert.equal(failed.cases[i].executor, 2)
    assert.equal(failed.cases[i].executed, 100)
    assert.deepEqual(item.history.slice(-3), [
      { ...version, result: 4, note: '人工复核', executor: 2, executed: 100 },
      { ...version, result: 4, executor: 2, executed: 200 },
      { ...version, result: 0, note: '重新规划', executor: 2, executed: 300 },
    ])
    assert.equal(item.result, 0)
    assert.ok(!('executor' in item) && !('executed' in item))
    assert.equal(item.assignee, 1)
    assert.equal(item.priority, 0)
    assert.deepEqual(item.source, before.cases[i].source)
  }
  assert.deepEqual(after.cases[0].history[0], evidence)
  assert.deepEqual(after.cases[3], before.cases[3])
})

test('invalid targets, malformed or forged patches and revoked access fail the whole batch', (t) => {
  const { store, bulk, read } = setup(t)
  const before = read()
  const patch = { assignee: 2, priority: 0, result: 1 }
  for (const caseIds of [undefined, null, {}, '1', [], [1, 1], [1, 999], [0], [-1], [1.5], ['2'], [1, , 2]]) {
    assert.throws(() => bulk(patch, { caseIds }), { status: 400 })
  }
  for (const invalid of [
    null, undefined, [], {}, { note: '没有结果' }, { assignee: null, note: '' },
    ...[0, 3, 4, 999, '2', false].map((assignee) => ({ ...patch, assignee })),
    ...[-1, 4, '0', false, 1.5].map((priority) => ({ ...patch, priority })),
    ...[-1, 5, '1', null, 1.5, true].map((result) => ({ ...patch, result })),
    ...[null, false, '长'.repeat(501)].map((note) => ({ ...patch, note })),
    ...['id', 'code', 'version', 'history', 'stepResults', 'source', 'executor', 'executed', 'remove']
      .map((key) => ({ ...patch, [key]: 1 })),
  ]) assert.throws(() => bulk(invalid), { status: 400 })
  assert.throws(() => bulk(patch, { caseId: 1 }), { status: 400 })
  assert.throws(() => bulk(patch, { planId: 2 }), { status: 404 })
  assert.throws(() => bulk(patch, { rev: 0 }), { status: 409 })
  for (const actor of [3, 4]) assert.throws(() => bulk(patch, { actor }), { status: 403 })
  const members = store.getMembers()
  members[1].projects = []
  store.set('members', members)
  assert.throws(() => bulk(patch), { status: 400 })
  assert.deepEqual(read(), before)
})

test('121 selected cases use one revision and only a non-reset run starts the plan', (t) => {
  const { bulk, read } = setup(t, 122)
  const caseIds = Array.from({ length: 121 }, (_, i) => i + 1)
  bulk({ result: 0 }, { caseIds })
  assert.equal(read().details.state, '未开始')
  const note = '测'.repeat(500)
  bulk({ result: 3, note }, { caseIds })
  const plan = read()
  assert.equal(plan.rev, 3)
  assert.equal(plan.details.state, '进行中')
  assert.ok(plan.cases.slice(0, 121).every((item) =>
    item.result === 3 && item.history.length === 2 && item.history[1].note === note))
  assert.equal(plan.cases[121].history, undefined)
})
