import test from 'node:test'
import assert from 'node:assert/strict'
import { fixtureStore } from '../fixtures/store.mjs'
import { libraryQuery } from '../../api/workspace/test-library.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'

const fields = {
  code: 'TC-A', title: '测试登录', module: '客户端 / 登录', maintainer: 2,
  importance: 0, caseType: '功能测试', automated: false, notes: '', precondition: '账号有效',
  steps: [{ description: '登录', expected: '进入首页' }],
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
  const change = (data) => {
    const input = { project: 1, actor: 2, kind: 'testLibrary', ...data }
    const result = store.mutate(input)
    sync.record(committedChange(input, result))
    return result
  }
  const createPlan = (name) => change({ kind: 'testPlan', action: 'create', name })
  const plan = (planId, rev, items) => change({ action: 'plan', planId, rev, items })
  const plans = () => store.getProjects()[0].testPlans
  return { store, change, createPlan, plan, plans, members, sync }
}

test('library input and query boundaries preserve case and project identity', (t) => {
  const { change, store } = setup(t)
  const save = { action: 'save', fields }
  for (const patch of [
    { steps: [] }, { steps: Array(51).fill(fields.steps[0]) }, { steps: [null] },
    { steps: [{ description: ' ', expected: '' }] }, { title: '字'.repeat(257) },
    { maintainer: 3 }, { maintainer: 4 }, { importance: -1 }, { automated: 'true' },
    { caseType: '未知' }, { module: '父//子' }, { precondition: false },
  ]) assert.throws(() => change({ ...save, fields: { ...fields, ...patch } }), { status: 400 })
  for (const actor of [3, 4]) assert.throws(() => change({ ...save, actor }), { status: 403 })
  const id = change(save)
  assert.throws(() => change({ ...save, fields: { ...fields, code: 'tc-a ' } }), { status: 400 })
  assert.throws(() => change({ ...save, id, version: 1, fields: { ...fields, code: 'A' } }), { status: 400 })
  assert.throws(() => change({ ...save, id, version: 2 }), { status: 409 })
  assert.equal(store.getProjects()[0].libraryRev, 1)
  for (const patch of [{ project: '0' }, { page: ['1'] }, { id: '-2' }, { children: 'yes' },
    { size: '5000' }, { module: 'a//b' }, { q: ['a'] }]) {
    assert.throws(() => libraryQuery({ project: '1', ...patch }), { status: 400 })
  }
})

test('different plans keep independent frozen versions, even after re-execution and reset', async (t) => {
  const { change, createPlan, plan, plans, sync, members } = setup(t)
  const first = createPlan('A')
  const second = createPlan('B')
  const { cursor } = await sync.read(members[1])
  const id = change({ action: 'save', fields })
  const delta = await sync.read(members[1], { cursor })
  assert.equal(delta.projects[0].libraryRev, 1)
  assert.equal(JSON.stringify(delta).includes(fields.title), false)
  for (const planId of [first, second]) plan(planId, 1, [{ id, version: 1 }])
  change({ kind: 'testPlan', action: 'execute', planId: first, caseId: 1, rev: 2, result: 4 })
  change({ kind: 'testPlan', action: 'execute', planId: first, caseId: 1, rev: 3, result: 0 })
  change({ action: 'save', id, version: 1, fields: { ...fields, title: '新版登录', notes: '新备注' } })
  const before = plans()
  assert.throws(() => plan(first, 4, [{ id, version: 2 }]), { status: 400 })
  assert.throws(() => plan(second, 2, [{ id, version: 1 }]), { status: 409 })
  assert.deepEqual(plans(), before)
  const item = plans()[1].cases[0]
  change({ kind: 'testPlan', action: 'saveCase', planId: second, caseId: item.id, rev: 2,
    fields: { code: item.code, title: item.title, module: item.module, assignee: 2, priority: 0 } })
  plan(second, 3, [{ id, version: 2 }])
  const [a, b] = plans().map((p) => p.cases[0])
  assert.equal(a.source.version, 1)
  assert.equal(a.title, fields.title)
  assert.equal(a.module, '客户端/登录')
  assert.equal(b.id, item.id)
  assert.equal(b.source.version, 2)
  assert.equal(b.title, '新版登录')
  assert.equal(b.assignee, 2)
  assert.equal(b.priority, 0)
  assert.deepEqual(a.history.map((h) => h.result), [4, 0])
  assert.equal((await sync.read(members[3])).projects.some((p) => p.id === 1), false)
})

test('planning rejects stale, duplicate, inaccessible, and mixed selections atomically', (t) => {
  const { change, createPlan, plan, plans } = setup(t)
  const planId = createPlan('规划')
  const a = { id: change({ action: 'save', fields }), version: 1 }
  const b = { id: change({ action: 'save', fields: { ...fields, code: 'TC-B' } }), version: 1 }
  const other = { id: change({ action: 'save', actor: 1, project: 2,
    fields: { ...fields, code: 'TC-X', maintainer: 1 } }), version: 1 }
  const before = plans()
  assert.throws(() => plan(planId, 0, [a]), { status: 409 })
  for (const items of [[b, a, a], [a, { ...b, version: 2 }], [], [null], Array(101).fill(a)]) {
    assert.throws(() => plan(planId, 1, items))
    assert.deepEqual(plans(), before)
  }
  assert.throws(() => change({ action: 'plan', actor: 4, planId, rev: 1, items: [other] }), { status: 403 })
  plan(planId, 1, [a, b])
  assert.deepEqual(plans()[0].cases.map((c) => c.code), ['TC-A', 'TC-B'])
  assert.equal(plans()[0].rev, 2)
  assert.throws(() => plan(planId, 2, [a]), { status: 400 })
})

test('4204 cases, 36 plans, 121 frozen rows: pages are bounded and unplanned cases never enter sync', async (t) => {
  const { store, change, createPlan, plan, sync, members } = setup(t)
  const query = libraryQuery({ project: '1', size: '100' })
  const page = (options) => store.libraryPage(members[1], { ...query, ...options })
  const refs = []
  for (let i = 1; i <= 4204; i++) {
    const id = change({ action: 'save', fields: {
      ...fields, code: 'SCALE-' + i, title: '合成用例 ' + i, module: '客户端/模块' + (i % 8),
    } })
    if (i <= 121) refs.push({ id, version: 1 })
  }
  const first = page({})
  assert.equal(first.total, 4204)
  assert.equal(first.modules.length, 8)
  assert.equal(first.items[0].code, 'SCALE-4204')
  assert.equal(page({ page: 43 }).items.length, 4)
  assert.equal(page({ q: 'scale-4204' }).total, 1)
  assert.equal(page({ module: '客户端' }).total, 0)
  assert.equal(page({ module: '客户端', children: true }).total, 4204)
  const samples = []
  for (let i = 0; i < 60; i++) {
    const start = performance.now()
    const hits = page({ page: i % 40 + 1, q: '合成用例', module: '客户端', children: true })
    samples.push(performance.now() - start)
    assert.equal(hits.items.length, 100)
  }
  samples.sort((a, b) => a - b)
  t.diagnostic('SQLite in-memory library page latency, 60 sequential queries, 100 rows/page: p95=' +
    samples[56].toFixed(2) + ' ms')
  for (let i = 1; i <= 36; i++) createPlan('计划 ' + i)
  plan(1, 1, refs.slice(0, 100))
  plan(1, 2, refs.slice(100))
  const snapshot = await sync.read(members[1])
  assert.equal(snapshot.projects[0].testPlans.length, 36)
  assert.equal(snapshot.projects[0].testPlans[0].cases.length, 121)
  assert.equal(JSON.stringify(snapshot).includes('SCALE-4204'), false)
})
