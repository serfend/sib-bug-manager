import assert from 'node:assert/strict'
import test from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'

const fields = { code: 'LOGIN-01', title: '登'.repeat(256), module: '账号/' + '入'.repeat(125) }
const source = {
  ...fields, id: 27, version: 3, author: 1, updated: 42, caseType: '功能测试', importance: 1,
  automated: false, maintainer: 2, precondition: '已有账号', notes: '测试环境',
  steps: [{ description: '打开登录页', expected: '' }, { description: '登录', expected: '进入首页' }],
}
const step = (result, actual = '') => ({ result, actual })

function setup(t) {
  const store = fixtureStore()
  t.after(() => store.close())
  const projects = store.getProjects()
  projects[0].testPlans = [{ id: 1, name: '回归', rev: 1, cases: [
    { ...fields, source, id: 1, result: 0, assignee: 2, priority: 1 },
    { id: 2, code: 'LOCAL', title: '手工用例', module: '', result: 0 },
  ] }]
  store.set('projects', projects)
  const read = () => store.getProjects()[0].testPlans[0]
  const write = (change) => store.mutate({
    actor: 1, project: 1, kind: 'testPlan', planId: 1, caseId: 1, action: 'execute', rev: read().rev, ...change,
  })
  return { read, write, store }
}

test('retests, quick results and resets append the frozen version without losing step evidence', (t) => {
  const { read, write } = setup(t)
  let now = 100
  t.mock.method(Date, 'now', () => ++now)
  const failed = [step(1, '页'.repeat(1000)), step(4, '返回 500')]
  const passed = [step(1), step(1, '已进入首页')]
  write({ result: 4, stepResults: failed, note: '  初次失败  ', actor: 2 })
  assert.throws(() => write({ rev: 1, result: 1, stepResults: passed }), { status: 409 })
  assert.equal(read().rev, 2)
  now = 101
  write({ result: 4, stepResults: failed })
  write({ result: 1, stepResults: passed, actor: 2 })
  write({ result: 1 })
  assert.equal(read().cases[0].executor, 1)
  write({ result: 0 })
  const plan = read()
  assert.equal(plan.rev, 6)
  assert.deepEqual(plan.cases[0], {
    ...fields, id: 1, source, assignee: 2, priority: 1, result: 0,
    history: [
      { version: 3, result: 4, stepResults: failed, executor: 2, executed: 101, note: '初次失败' },
      { version: 3, result: 4, stepResults: failed, executor: 1, executed: 102 },
      { version: 3, result: 1, stepResults: passed, executor: 2, executed: 103 },
      { version: 3, result: 1, executor: 1, executed: 104 },
      { version: 3, result: 0, executor: 1, executed: 105 },
    ],
  })
})

test('each pair of step outcomes admits only its consistent overall result, never reset', (t) => {
  const { read, write } = setup(t)
  // Rows/columns: untested, passed, skipped, blocked, failed. Null means incomplete.
  const expected = [
    [null, null, 2, 3, 4],
    [null, 1, 2, 3, 4],
    [2, 2, 2, 3, 4],
    [3, 3, 3, 3, 4],
    [4, 4, 4, 4, 4],
  ]
  for (const [first, row] of expected.entries()) {
    for (const [second, allowed] of row.entries()) {
      for (let result = 0; result <= 4; result++) {
        const input = { result, stepResults: [step(first), step(second)] }
        if (allowed === result) assert.equal(write(input), 1)
        else assert.throws(() => write(input), { status: 400 }, JSON.stringify(input))
      }
    }
  }
  assert.equal(read().rev, 23)
  assert.equal(read().cases[0].history.length, 22)
})

test('malformed steps, forged snapshots, legacy steps and revoked permissions leave no partial run', (t) => {
  const { read, write, store } = setup(t)
  const before = read()
  const valid = [step(1), step(1)]
  for (const stepResults of [
    null, false, {}, [], [step(1)], [...valid, step(1)], [step(1), ,],
    ...[null, {}, { result: 1 }, { actual: '' }, step(1, null), step(1, ' '.repeat(1001)),
      step(-1), step(1.5), step(5), step('1'), { ...step(1), version: 4 }, { ...step(1), executor: 2 },
    ].map((bad) => [step(1), bad]),
  ]) {
    assert.throws(() => write({ result: 1, stepResults }), { status: 400 })
  }
  for (const patch of [{ version: 3 }, { version: 4 }, { source }, { caseId: 2, stepResults: valid }]) {
    assert.throws(() => write({ result: 1, ...patch }), { status: 400 })
  }
  const members = store.getMembers()
  members[1].role = '观察员'
  store.set('members', members)
  assert.throws(() => write({ result: 1, stepResults: valid, actor: 2 }), { status: 403 })
  assert.deepEqual(read(), before)
})

test('planning fields accept library limits but cannot change the snapshot or relax legacy limits', (t) => {
  const { read, write } = setup(t)
  const before = read()
  const save = (patch, caseId = 1) => write({ action: 'saveCase', caseId, fields: { ...fields, ...patch } })
  for (const patch of [{ code: 'OTHER' }, { title: '新标题' }, { module: '' }, { source }, { version: 2 }]) {
    assert.throws(() => save(patch), { status: 400 })
  }
  for (const patch of [{ module: '' }, { title: '短标题' }]) {
    assert.throws(() => save({ ...patch, code: 'LOCAL' }, 2), { status: 400 })
  }
  assert.deepEqual(read(), before)
  save({ assignee: 3, priority: 0 })
  assert.deepEqual(read().cases[0], { ...before.cases[0], assignee: 3, priority: 0 })
  save({ assignee: null, priority: null })
  assert.deepEqual(read().cases[0], { ...fields, id: 1, source, result: 0 })
})
