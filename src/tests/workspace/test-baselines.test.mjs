import assert from 'node:assert/strict'
import test from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'

const fields = {
  code: 'TC-1', title: '登录', module: '身份/登录', precondition: '已注册', notes: '用例说明',
  caseType: '功能测试', importance: 2, automated: false, maintainer: 2,
  steps: [{ description: '输入账号', expected: '进入首页' }],
}

function setup(t) {
  const store = fixtureStore()
  t.after(store.close)
  const members = store.getMembers()
  members[1].projects = [1]
  members[2].role = '观察员'
  members[3].projects = [2]
  store.set('members', members)
  const sync = createWorkspaceSync(sqliteSyncSource(store))
  function write(change) {
    const input = { actor: 1, project: 1, kind: 'baseline', ...change }
    const result = store.mutate(input)
    sync.record(committedChange(input, result))
    return result
  }
  const save = (data, extra) => write({ kind: 'testLibrary', action: 'save', fields: data, ...extra })
  const first = save(fields)
  const second = save({ ...fields, code: 'TC-2', title: '登出' })
  const planId = write({ kind: 'testPlan', action: 'create', name: '第一计划' })
  const plan = (rev, items, target = planId) => write({ kind: 'testLibrary', action: 'plan', planId: target, rev, items })
  plan(1, [{ id: second, version: 1 }, { id: first, version: 1 }])
  const freeze = { action: 'freeze', planId, rev: 2, reviewer: 2, name: '  第一基线  ', description: '  说明 ' }
  const project = () => store.getProjects()[0]
  return { store, write, sync, members, save, plan, planId, freeze, project, first, second }
}

test('freeze preserves the selected versions and order, not latest heads, run evidence, assignments or links', async (t) => {
  const { store, write, sync, members, save, plan, planId, freeze, project, first, second } = setup(t)
  const original = project().testPlans[0].cases.map((item) => item.source)
  const run = { kind: 'testPlan', planId, caseId: 2 }
  write({ ...run, action: 'saveCase', rev: 2, fields: { code: fields.code, title: fields.title, module: fields.module,
    assignee: 2, priority: 0 } })
  write({ ...run, action: 'execute', rev: 3, result: 4, note: '执行记录', stepResults: [{ result: 4, actual: '报错' }] })
  const issueId = write({ kind: 'create', fields: { title: '异常', testLink: { planId, caseId: 2, run: 1 } } })
  save({ ...fields, title: '登录改版' }, { id: first, version: 1 })
  const viewer = await sync.read(members[2])
  const outsider = await sync.read(members[3])
  let time = 1000
  t.mock.method(Date, 'now', () => time)
  const baselineId = write({ ...freeze, rev: 4 })
  assert.deepEqual(committedChange({ kind: 'baseline', ...freeze }, baselineId), { directory: true })
  const frozen = { id: baselineId, rev: 1, name: '第一基线', description: '说明', owner: 1, reviewer: 2,
    planId, planName: '第一计划', created: time, items: original, decisions: [] }
  assert.deepEqual(project().baselines, [frozen])
  assert.equal(project().testPlans[0].rev, 4)
  const delta = await sync.read(members[2], { cursor: viewer.cursor })
  assert.equal(delta.type, 'delta')
  assert.deepEqual(delta.projects[0].baselines, [frozen])
  assert.deepEqual((await sync.read(members[3], { cursor: outsider.cursor })).projects, [{ id: 2, name: 'B' }])
  save({ ...fields, code: 'TC-2', title: '登出改版' }, { id: second, version: 1 })
  plan(4, [{ id: second, version: 2 }])
  write({ kind: 'testPlan', action: 'rename', planId, rev: 5, name: '已改名' })
  assert.deepEqual(project().baselines, [frozen])
  const approve = { action: 'decide', actor: 2, baselineId, result: '通过' }
  time = 1100
  assert.equal(write({ ...approve, rev: 1, sourceId: first, comment: '  无误 ' }), baselineId)
  time = 1200
  write({ ...approve, rev: 2, sourceId: second, comment: '' })
  const makePlan = { action: 'plan', baselineId, rev: 3, name: '基线计划' }
  assert.throws(() => write(makePlan), { status: 400 })
  time = 1300
  assert.equal(write({ action: 'complete', actor: 2, baselineId, rev: 3 }), baselineId)
  const reviewed = { ...frozen, rev: 4, completed: time, decisions: [
    { sourceId: first, result: '通过', user: 2, comment: '无误', time: 1100 },
    { sourceId: second, result: '通过', user: 2, comment: '', time: 1200 },
  ] }
  assert.deepEqual(project().baselines, [reviewed])
  assert.throws(() => write(makePlan), { status: 409 })
  for (const name of [' ', ' 已改名 ', '名'.repeat(257)]) {
    assert.throws(() => write({ ...makePlan, rev: 4, name }), { status: 400 })
  }
  const newId = write({ ...makePlan, rev: 4, actor: 5 })
  assert.equal(newId, 2)
  assert.deepEqual(project().testPlans[1], { id: newId, rev: 1, name: '基线计划',
    cases: original.map((source, i) => ({ id: i + 1, code: source.code, title: source.title, module: source.module,
      source, result: 0 })) })
  assert.deepEqual(store.getIssue(issueId).testLink, { planId, caseId: 2, run: 1 })
  assert.deepEqual(project().baselines, [reviewed])
  assert.throws(() => write({ ...makePlan, rev: 4 }), { status: 400 })
})

test('only the current reviewer can decide once or complete, and rejection prevents plan generation', async (t) => {
  const { store, write, freeze, project, first, second, sync, members } = setup(t)
  const baselineId = write(freeze)
  const reject = { action: 'decide', actor: 2, baselineId, rev: 1, sourceId: second, result: '驳回', comment: '修订' }
  const complete = { action: 'complete', actor: 2, baselineId, rev: 1 }
  const before = project()
  const { cursor } = await sync.read(members[1])
  for (const actor of [1, 3, 4, 5]) {
    assert.throws(() => write({ ...reject, actor }), { status: 403 })
    assert.throws(() => write({ ...complete, actor }), { status: 403 })
  }
  assert.throws(() => write(complete), { status: 400 })
  for (const patch of [{ sourceId: 999 }, { sourceId: '1' }, { comment: null }, { comment: '  ' },
    { comment: '字'.repeat(1001) }, { result: '同意' }, { time: 0 }, { user: 2 }, { items: [] }]) {
    assert.throws(() => write({ ...reject, ...patch }), { status: 400 })
  }
  assert.deepEqual(project(), before)
  assert.deepEqual(await sync.read(members[1], { cursor }), { type: 'delta', cursor })
  const original = members[1]
  for (const change of [{ projects: [2] }, { role: '观察员' }]) {
    store.set('members', members.map((member) => member.id === 2 ? { ...original, ...change } : member))
    assert.throws(() => write(reject), { status: 403 })
  }
  store.set('members', members)
  write(reject)
  assert.throws(() => write(reject), { status: 409 })
  assert.throws(() => write({ ...reject, rev: 2, result: '通过' }), { status: 400 })
  assert.throws(() => write({ ...complete, rev: 2 }), { status: 400 })
  write({ ...reject, rev: 2, sourceId: first, result: '通过', comment: '字'.repeat(1000) })
  write({ ...complete, rev: 3 })
  const finished = project()
  assert.throws(() => write({ ...reject, rev: 4 }), { status: 400 })
  assert.throws(() => write({ ...complete, rev: 4 }), { status: 400 })
  assert.throws(() => write({ action: 'plan', baselineId, rev: 4, name: '禁止' }), { status: 400 })
  assert.deepEqual(project(), finished)
})

test('freeze rejects stale, manual, empty, forged or unauthorized snapshots and permits self-review', (t) => {
  const { write, freeze, project, planId } = setup(t)
  const empty = write({ kind: 'testPlan', action: 'create', name: '空计划' })
  const before = project()
  for (const patch of [{ reviewer: 3 }, { reviewer: 4 }, { reviewer: 99 }, { reviewer: '2' }, { owner: 2 },
    { created: 1 }, { items: [] }, { decisions: [] }, { completed: 1 }, { action: 'unknown' }, { name: 42 },
    { name: ' ' }, { name: '名'.repeat(129) }, { description: null }, { description: '字'.repeat(1001) },
    { planId: empty, rev: 1 }]) {
    assert.throws(() => write({ ...freeze, ...patch }), { status: 400 })
  }
  for (const actor of [3, 4, 999]) assert.throws(() => write({ ...freeze, actor }), { status: 403 })
  assert.throws(() => write({ ...freeze, project: 2 }), { status: 404 })
  assert.throws(() => write({ ...freeze, rev: 1 }), { status: 409 })
  assert.deepEqual(project(), before)
  const name = '名'.repeat(128)
  const baselineId = write({ ...freeze, name, description: '字'.repeat(1000), reviewer: 1 })
  assert.throws(() => write({ ...freeze, name: ' ' + name + ' ' }), { status: 400 })
  write({ action: 'decide', baselineId, rev: 1, sourceId: 1, result: '通过', comment: '' })
  write({ kind: 'testPlan', action: 'saveCase', planId, rev: 2, fields: { code: 'M', title: '手工', module: '' } })
  assert.throws(() => write({ ...freeze, rev: 3 }), /手工用例/)
  assert.equal(project().baselines.length, 1)
})

test('freeze enforces the 500-case limit and a 2 MiB UTF-8 budget atomically', (t) => {
  const { write, plan, save, freeze, project } = setup(t)
  const refs = Array.from({ length: 499 }, (_, i) => ({ id: save({ ...fields, code: 'X' + i }), version: 1 }))
  const extra = refs.pop()
  let rev = 2
  for (let i = 0; i < refs.length; i += 100) plan(rev++, refs.slice(i, i + 100))
  write({ ...freeze, rev })
  assert.equal(project().baselines[0].items.length, 500)
  plan(rev++, [extra])
  assert.throws(() => write({ ...freeze, rev, name: '超量' }), /500/)
  const large = write({ kind: 'testPlan', action: 'create', name: '大量步骤' })
  const text = '字'.repeat(1000)
  const steps = Array.from({ length: 50 }, () => ({ description: text, expected: text }))
  const big = Array.from({ length: 7 }, (_, i) => ({ id: save({ ...fields, code: 'L' + i, steps }), version: 1 }))
  plan(1, big, large)
  const before = project()
  assert.throws(() => write({ ...freeze, name: '超大', planId: large }), /2 MB.*拆分/)
  assert.deepEqual(project(), before)
})
