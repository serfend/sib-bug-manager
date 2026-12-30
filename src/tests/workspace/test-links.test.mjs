import assert from 'node:assert/strict'
import test from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'
import { archiveInput } from '../fixtures/verification-plan.mjs'

const plan = { planId: 1 }
const otherPlan = { planId: 2 }
const item = { ...plan, caseId: 1 }
const failure = { ...item, run: 1 }
const passed = { ...item, run: 3 }
const untested = { ...plan, caseId: 2 }
const legacy = { ...plan, caseId: 3, run: 1 }
const note = '敏感执行备注'.repeat(60)

function setup(t) {
  const store = fixtureStore()
  t.after(() => store.close())
  const members = store.getMembers()
  members[1].projects = [1]
  members[2].role = '观察员'
  store.set('members', members)
  const base = { title: '登录', module: '', result: 0 }
  const history = [4, 0, 1].map((result, i) => ({ result, executor: 2, executed: i + 1, note }))
  const cases = [
    { ...base, id: 1, code: 'TC，1', result: 1, executor: 2, executed: 3, history },
    { ...base, id: 2, code: 'TC-2' },
    { ...base, id: 3, code: 'TC-3', result: 4, executor: 1, executed: 5 },
    { ...base, id: 4, code: 'TC-4', result: 4, executor: 2, executed: 51,
      history: Array.from({ length: 51 }, (_, i) => ({ result: 4, executor: 2, executed: i + 1 })) },
  ]
  const projects = store.getProjects()
  projects[0].testPlans = [
    { id: 1, name: '登录，回归', rev: 1, cases },
    { id: 2, name: '第二计划', rev: 1, cases: [] },
  ]
  projects[1].testPlans = [{ id: 1, name: '另一项目', rev: 1, cases: [{ ...base, id: 1, code: 'B' }] }]
  store.set('projects', projects)
  const create = (fields = {}, project = 1) =>
    store.mutate({ kind: 'create', actor: 1, project, fields: { title: '缺陷', ...fields } })
  const edit = (id, rev, fields, actor = 1) =>
    store.mutate({ kind: 'edit', project: 2, actor, targets: [{ id, rev }], fields })
  return { store, create, edit, read: store.getIssue }
}

test('ordered test links retain plan, case and original run positions; both write formats are idempotent', (t) => {
  const { create, edit, read } = setup(t)
  const links = [failure, passed, item, untested, plan, otherPlan]
  const id = create({ testLinks: links })
  const before = read(id)
  assert.deepEqual(before.testLink, failure)
  assert.deepEqual(before.testLinks, links)
  assert.match(before.history[0].action, /创建了缺陷.*第1次执行.*第3次执行/)
  assert.doesNotMatch(before.history[0].action, /敏感执行备注/)
  edit(id, 1, { testLinks: [{ run: 1, caseId: 1, planId: 1 }, ...links.slice(1)] })
  edit(id, 1, { testLink: failure })
  assert.deepEqual(read(id), before)
  const reordered = [passed, failure, ...links.slice(2)]
  edit(id, 1, { testLinks: reordered })
  assert.deepEqual(read(id).testLinks, reordered)
  assert.deepEqual(read(id).testLink, passed)
  assert.match(read(id).history.at(-1).action, /顺序.*第3次执行.*第1次执行/)
  edit(id, 2, { testLinks: [failure, untested] })
  assert.match(read(id).history.at(-1).action, /取消.*第3次执行/)
  assert.deepEqual(read(id).testLinks, [failure, untested])
  edit(id, 3, { testLinks: [untested] })
  assert.deepEqual(read(id).testLink, untested)
  assert.ok(!('testLinks' in read(id)))
  edit(id, 4, { testLinks: [] })
  const cleared = read(id)
  assert.ok(!('testLink' in cleared) && !('testLinks' in cleared))
  edit(id, 5, { testLinks: null })
  edit(id, 5, { testLink: null })
  assert.deepEqual(read(id), cleared)
})

test('old writes replace or remove just the primary link and legacy summaries survive subsequent runs', (t) => {
  const { store, create, edit, read } = setup(t)
  const id = create({ testLink: plan })
  assert.deepEqual(read(id).testLink, plan)
  assert.ok(!('testLinks' in read(id)))
  edit(id, 1, { testLinks: [plan, legacy, otherPlan] })
  store.mutate({ kind: 'testPlan', project: 1, actor: 1, action: 'execute', planId: 1, caseId: 3, rev: 1, result: 0 })
  const before = read(id)
  assert.throws(() => edit(id, 2, { testLink: otherPlan }), { status: 400 })
  assert.deepEqual(read(id), before)
  edit(id, 2, { testLink: passed })
  assert.deepEqual(read(id).testLinks, [passed, legacy, otherPlan])
  assert.deepEqual(read(id).testLink, passed)
  const activity = read(id).history.at(-1).action
  assert.match(activity, /登录,回归.*TC,1.*第3次执行/)
  assert.doesNotMatch(activity, /，|敏感执行备注/)
  edit(id, 3, { testLink: null })
  assert.deepEqual(read(id).testLinks, [legacy, otherPlan])
  assert.deepEqual(read(id).testLink, legacy)
  edit(id, 4, { testLink: null })
  assert.deepEqual(read(id).testLink, otherPlan)
  assert.ok(!('testLinks' in read(id)))
  edit(id, 5, { testLinks: [failure, legacy] })
  edit(id, 6, { testLinks: null })
  assert.ok(!('testLink' in read(id)) && !('testLinks' in read(id)))
})

test('invalid, duplicate, conflicting or excessive links never commit partial changes', (t) => {
  const { create, edit, read } = setup(t)
  const id = create({ testLinks: [failure] })
  const before = read(id)
  const refs = Array.from({ length: 51 }, (_, i) => ({ ...plan, caseId: 4, run: i + 1 }))
  for (const testLinks of [
    false, {}, plan, [null], [undefined], [[]], [{}], [{ planId: '1' }], [{ planId: 0 }], [{ planId: 3 }],
    [{ ...plan, project: 2 }], [{ ...plan, caseId: null }], [{ ...otherPlan, caseId: 1 }],
    [{ ...plan, run: 1 }], [{ ...untested, run: 1 }], [{ ...failure, executor: 3 }],
    ...[0, -1, 1.5, '1', null, 2, 4, Number.MAX_SAFE_INTEGER + 1].map((run) => [{ ...item, run }]),
    [plan, plan], [failure, { run: 1, planId: 1, caseId: 1 }], [item, item], refs,
  ]) {
    assert.throws(() => edit(id, 1, { title: '回滚', testLinks }), { status: 400 })
  }
  for (const fields of [{ testLinks: null, testLink: null }, { testLink: item, testLinks: [failure] }]) {
    assert.throws(() => create(fields), { status: 400 })
    assert.throws(() => edit(id, 1, fields), { status: 400 })
  }
  assert.throws(() => create({ testLink: { ...item, run: 2 } }), { status: 400 })
  assert.deepEqual(read(id), before)
  edit(id, 1, { testLinks: refs.slice(0, 50) })
  assert.deepEqual(read(id).testLinks, refs.slice(0, 50))
})

test('link edits check actual target projects, state permissions and revisions for the entire batch', (t) => {
  const { store, create, edit, read } = setup(t)
  const id = create({ testLink: plan, owner: 2 })
  const other = create({}, 2)
  const before = [read(id), read(other)]
  const fields = { testLinks: [failure, passed], tags: [0], state: 1 }
  const batch = (actor, rev) => store.mutate({ kind: 'edit', project: 1, actor, fields,
    targets: [{ id, rev: 1 }, { id: other, rev }] })
  assert.throws(() => create({ testLinks: [failure] }, 2), { status: 400 })
  assert.throws(() => edit(id, 1, fields, 3), { status: 403 })
  assert.throws(() => batch(2, 1), { status: 404 })
  assert.throws(() => batch(1, 0), { status: 409 })
  assert.throws(() => batch(1, 1), { status: 400 })
  assert.deepEqual([read(id), read(other)], before)
  edit(id, 1, fields, 2)
  const started = read(id)
  assert.deepEqual(started.testLinks, fields.testLinks)
  assert.deepEqual(started.tags, [0])
  assert.equal(started.owner, 2)
  assert.equal(started.history.length, 2)
  assert.equal(started.history[1].fromState, 0)
  assert.equal(started.history[1].toState, 1)
  edit(id, 2, { state: 2 }, 2)
  const pending = read(id)
  assert.throws(() => edit(id, 3, { testLinks: [], state: 3 }, 2), { status: 403 })
  assert.throws(() => edit(id, 3, { testLinks: [passed], state: 3 }), { status: 400, message: /提交验证方案/ })
  assert.throws(() => edit(id, 2, { testLinks: null }), { status: 409 })
  assert.deepEqual(read(id), pending)
  store.mutate(archiveInput(id, 3, 2))
  edit(id, 4, { testLinks: [passed], state: 3 })
  assert.equal(read(id).state, 3)
  assert.deepEqual(read(id).testLink, passed)
})
