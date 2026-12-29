import assert from 'node:assert/strict'
import test from 'node:test'
import { finderIndex, searchFinder } from '../../web/client/features/finder/search.mjs'

const user = { id: 1, role: '观察员', name: '林敏', projects: [1, 2] }
const directory = [
  user,
  { id: 2, role: '测试工程师', name: '陈静', projects: [2] },
  { id: 3, role: '产品经理', name: '李明', workspace: true },
  { id: 4, role: '开发工程师', name: '隐藏成员', projects: [3] },
]

function issue(id, project, title, updated, extra) {
  return {
    id, project, title, updated, owner: 1, reporter: 3, state: 0, module: 2, priority: 1, version: 0,
    description: '', tags: [1], ...extra,
  }
}

function plan(id, name) {
  return {
    id, name, cases: [
      { id: 1, code: 'TC-007', title: '账户快速登录', module: '认证', result: 4, executed: 24, assignee: 1 },
      { id: 2, code: 'TC-0071', title: '重置密码', module: '认证', result: 0, history: [{ executed: 28, result: 0 }] },
    ],
  }
}

const projects = [
  { id: 1, name: '商城', parentId: 3, testPlans: [plan(1, '日常回归'), plan(2, '发布检查')] },
  { id: 2, name: '仓储', workflow: 'kanban', defectProfile: 'gsx',
    testPlans: [{ ...plan(1, '版本回归'), details: { owner: 2, state: '已完成', category: '发布测试' } }],
    baselines: [{ id: 1, name: '验收版本', planId: 1, planName: '冻结前计划名', reviewer: 2, owner: 3,
      created: 13, decisions: [{ time: 36 }], items: [{ title: '非计划内的冻结快照' }] }] },
  { id: 3, name: '保密项目', testPlans: [plan(1, '保密计划')], baselines: [{ id: 1, name: '保密基线' }] },
]
const rows = [
  issue(123, 1, '登录状态失效', 35, { description: '参考 SIB-12' }),
  issue(12, 2, '登录', 6, { state: 3, tester: 2, department: '研发部', productModel: 'GS-20' }),
  issue(6, 1, '登录', 5),
  issue(7, 1, '登录', 9),
  issue(8, 1, '登录入口', 15, { owner: 4, department: '未启用的字段' }),
  issue(41, 3, '保密缺陷', 50),
  issue(42, 4, '丢失项目的缺陷', 60),
]
const data = { user, directory, rows, projects }
const review = () => ({ status: '评审中' })
const index = finderIndex(data, review)
const find = (q, kind, current = 1) => searchFinder(index, q, current, kind).matches

test('exact issue numbers never match longer IDs, references, or other numeric fields', () => {
  for (const q of ['#12', 'sib-12', 'SIB12', 'ＳＩＢ－００１２', '  #12  仓储 ', '登录 sib-12']) {
    assert.deepEqual(find(q).map((r) => r.target), [{ kind: 'issue', id: 12 }], q)
  }
  assert.equal(find('12')[0].code, 'SIB-12')
  assert.deepEqual(find('#12 商城'), [])
  assert.deepEqual(find('sib-1'), [])
  assert.deepEqual(find('sib-12 #123'), [])
})

test('title equality beats partial matches, then current project and update time break ties', () => {
  const ids = (current) => find('登录', 'issue', current).map((r) => r.id)
  assert.deepEqual(ids(1), [7, 6, 12, 123, 8])
  assert.deepEqual(ids(2), [12, 7, 6, 123, 8])
  assert.deepEqual(find('商城 登录', 'issue').map((r) => r.id), [7, 6, 123, 8])
  assert.deepEqual(find('商城')[0].target, { kind: 'project', project: 1 })
  assert.deepEqual(find('版本回归')[0].target, { kind: 'plan', project: 2, plan: 1 })
})

test('multi-word search combines authorized fields, workflow labels and ordered fuzzy title terms', () => {
  const [match] = find('gs-20　陈静  研发部\t已发布 前端 李明 支付系统')
  assert.equal(match.id, 12)
  assert.equal(match.status, '已发布')
  assert.equal(find('登失 林敏 待处理', 'issue')[0].id, 123)
  assert.deepEqual(find('失登', 'issue'), [])
  assert.equal(find('发布测试 陈静 已完成', 'plan')[0].title, '版本回归')
  assert.equal(find('参考', 'issue')[0].id, 123)
  assert.deepEqual(find('未启用的字段'), [])
  assert.deepEqual(find('([.*]+)$'), [])
})

test('same case IDs and codes stay distinct across plans and projects, with exact codes ranked first', () => {
  const matches = find('tc-007', 'case', 2)
  assert.deepEqual(matches.slice(0, 3).map((r) => r.target), [
    { kind: 'plan', project: 2, plan: 1, caseId: 1 },
    { kind: 'plan', project: 1, plan: 1, caseId: 1 },
    { kind: 'plan', project: 1, plan: 2, caseId: 1 },
  ])
  assert.equal(matches.length, 6)
  assert.equal(new Set(matches.map((r) => r.key)).size, 6)
  const results = find('商城 发布检查 认证 失败 林敏 tc-007')
  assert.deepEqual(results.map((r) => r.target), [matches[2].target])
  assert.equal(results[0].detail, '发布检查')
  assert.equal(results[0].status, '失败')
})

test('recent activity and per-type counts use real timestamps, including resets and review decisions', () => {
  const recent = searchFinder(index, '  ', 1)
  assert.deepEqual(recent.counts, { all: 17, issue: 5, project: 2, plan: 3, case: 6, baseline: 1 })
  assert.equal(recent.matches[0].updated, 36)
  assert.equal(recent.matches[0].kind, 'baseline')
  assert.deepEqual(find('冻结前计划名 评审中 陈静')[0].target, { kind: 'baseline', project: 2, baseline: 1 })
  assert.deepEqual(find('非计划内的冻结快照'), [])
  assert.equal(find('', 'case')[0].updated, 28)
  assert.equal(find('日常回归', 'plan')[0].status, '进行中')
  const filtered = searchFinder(index, '仓储', 1, 'plan')
  assert.equal(filtered.matches.length, 1)
  assert.deepEqual(filtered.counts, { all: 6, issue: 1, project: 1, plan: 1, case: 2, baseline: 1 })
})

test('scope changes exclude stale rows, hidden parents, directory entries and nested objects before indexing', () => {
  const snapshot = structuredClone(data)
  for (const q of ['保密', '隐藏成员', '#41', '#42', '丢失项目']) assert.deepEqual(find(q), [])
  const reduced = finderIndex({ ...data, user: { ...user, projects: [1] } }, assert.fail)
  assert.ok(reduced.length > 0)
  assert.ok(reduced.every((item) => item.project === 1))
  for (const q of ['陈静', '仓储', '验收版本', '版本回归', '#12']) {
    assert.equal(searchFinder(reduced, q, 2).counts.all, 0)
  }
  assert.deepEqual(finderIndex({ ...data, user: { ...user, projects: [] } }, assert.fail), [])
  const granted = finderIndex({ ...data, projects: projects.slice(0, 2), user: directory[2] }, review)
  assert.deepEqual(granted, index)
  assert.deepEqual(data, snapshot)
})

test('limit is applied only after ranking, even for a match at the end of thousands of rows', () => {
  const many = Array.from({ length: 4000 }, (_, i) => issue(i + 1, 1, '同步故障 ' + i, i + 1))
  const all = finderIndex({ ...data, rows: [...many, issue(5000, 2, '同步故障', 0)] }, review)
  const result = searchFinder(all, '同步故障', 1)
  assert.equal(result.counts.all, 4001)
  assert.equal(result.matches[0].id, 5000)
  assert.equal(result.matches.at(-1).id, 1)
})
