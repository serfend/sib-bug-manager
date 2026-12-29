import assert from 'node:assert/strict'
import test from 'node:test'
import { duplicateOptions } from '../../web/client/features/issues/duplicate-ranking.mjs'
import { duplicateCandidates } from '../../web/client/features/issues/duplicates.mjs'
import { analyze, releaseRisk } from '../../web/client/features/analytics/analytics.mjs'
import { personalWork } from '../../web/client/features/today/tasks.mjs'

const user = { id: 1, name: '成员', role: '开发工程师', projects: [1] }
const source = {
  id: 1, project: 1, owner: 1, reporter: 1, title: '订单 提交后白屏', module: 2, version: 0,
  state: 2, priority: 0, testLink: { planId: 1, caseId: 1, run: 1 }, created: Date.now(), history: [],
}

test('duplicate recommendations explain normalized titles and the same case, exact id search can override ranking', () => {
  const list = [
    source,
    { ...source, id: 3, title: '订单，提交后白屏', testLink: undefined },
    { ...source, id: 4, title: '支付响应异常', testLinks: [{ planId: 1, caseId: 1, run: 2 }] },
    { ...source, id: 5, title: '移动端支付失败', testLink: { planId: 2, caseId: 1 } },
    { ...source, id: 50, title: '订单提交后白屏' },
  ]
  const options = duplicateOptions(source, list, user, '')
  assert.deepEqual(options.map((o) => o.issue.id), [50, 3, 4])
  assert.match(options[0].reasons, /标题相同/)
  assert.match(options[2].reasons, /同一用例/)
  assert.equal(duplicateOptions(source, list, user, 'sib-5')[0].issue.id, 5)
  assert.equal(duplicateOptions(source, list, user, '支付失败')[0].issue.id, 5)
})

test('manual searches never expose self, other projects, inaccessible targets or existing sources', () => {
  const list = [
    source,
    { ...source, id: 2, reporter: 2 },
    { ...source, id: 3, project: 2 },
    { ...source, id: 4, duplicateOf: 2 },
  ]
  for (const term of ['', '订单', 'SIB-3', '4']) assert.deepEqual(duplicateOptions(source, list, user, term), [])
  assert.deepEqual(duplicateCandidates(list).map((row) => row.issue.id), [1, 2, 3])
  assert.deepEqual(duplicateOptions({ ...source, duplicateSources: [2] }, list, user, ''), [])
  assert.deepEqual(duplicateOptions(source, list, { ...user, role: '观察员' }, ''), [])
  assert.deepEqual(duplicateOptions(source, list, { ...user, role: '项目管理员' }, '').map((r) => r.issue.id), [2])
})

test('current groups count once in workload, trends and risk, without manufacturing a closure', () => {
  const projects = [{ id: 1, name: '项目' }]
  for (const workflow of ['legacy', 'scrum', 'kanban', 'waterfall', 'hybrid']) {
    const primary = { ...source, workflow, id: 2, priority: 2, state: 1, duplicateSources: [1] }
    const rows = [{ ...source, workflow, duplicateOf: 2 }, primary]
    assert.deepEqual(personalWork(user, projects, rows).tasks.map((task) => task.code), ['SIB-2'])
    assert.equal(analyze(rows).days.at(-1).total, 1)
    assert.equal(analyze(rows).closed, 0)
    assert.equal(releaseRisk(rows).risk, 'review')
    assert.equal(releaseRisk(rows).closed, 0)
    assert.equal(releaseRisk(rows).verifying, 0)
    assert.equal(releaseRisk([rows[0]]).risk, 'empty')
    assert.equal(releaseRisk([source, primary]).risk, 'blocked')
  }
})
