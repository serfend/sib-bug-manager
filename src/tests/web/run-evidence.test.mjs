import test from 'node:test'
import assert from 'node:assert/strict'
import { applyTestLinks } from '../../api/workspace/test-links.mjs'
import { evidenceAction, runEvidence } from '../../web/client/features/issues/run-evidence.mjs'
import { testLinkError } from '../../web/client/features/issues/test-link-fields.mjs'

const link = { planId: 7, caseId: 2, run: 3 }
const source = {
  version: 2, precondition: '已登录', notes: '库维护说明',
  steps: [
    { description: '打开订单', expected: '显示列表' },
    { description: '查看详情', expected: '显示金额' },
    { description: '导出明细', expected: '下载文件' },
    { description: '删除订单', expected: '订单消失' },
  ],
}
const failed = {
  result: 4, version: 2, executor: 19, executed: 300, note: '仅离线环境复现',
  stepResults: [
    { result: 1, actual: '列表正常' },
    { result: 4, actual: '金额显示为空' },
    { result: 3, actual: '导出按钮不可用' },
    { result: 0, actual: '' },
  ],
}
const item = {
  id: 2, code: 'TC-20', title: '核对订单', result: 1, source,
  history: [
    { result: 3, version: 2, executor: 6, executed: 100, note: '帐号锁定' },
    { result: 0, version: 2, executor: 6, executed: 200 },
    failed,
    { result: 1, version: 2, executor: 3, executed: 400, note: '复测通过' },
    { result: 2, version: 2, executor: 6, executed: 500 },
  ],
}
const project = (entry = item) => ({
  id: 5,
  testPlans: [
    { id: 1, name: '其他计划', cases: [{ ...item, title: '同编号用例' }] },
    { id: link.planId, name: '离线回归', cases: [entry] },
  ],
})

test('the original history slot survives reset, retest and single-link normalization', () => {
  const snapshot = project()
  const before = structuredClone(snapshot)
  const evidence = runEvidence(snapshot, link)
  assert.deepEqual(evidence.link, link)
  assert.equal(evidence.planName, '离线回归')
  assert.equal(evidence.code, 'TC-20')
  assert.equal(evidence.version, 2)
  assert.equal(evidence.executor, 19)
  assert.equal(evidence.executed, 300)
  assert.deepEqual(evidence.fields, {
    title: '【失败】TC-20 核对订单',
    description: [
      '步骤 2 · 失败', '预期结果：显示金额', '实际结果：金额显示为空',
      '步骤 3 · 受阻', '预期结果：下载文件', '实际结果：导出按钮不可用', '执行备注：仅离线环境复现',
    ].join('\n'),
    steps: '前置条件：已登录\n步骤 1：打开订单\n步骤 2：查看详情\n步骤 3：导出明细',
  })
  const draft = { ...evidence.fields, testLinks: [evidence.link] }
  assert.equal(testLinkError(snapshot.testPlans, draft.testLinks), '')
  const issue = {}
  applyTestLinks(issue, draft, snapshot.testPlans)
  assert.deepEqual(issue.testLink, link)
  assert.deepEqual(snapshot, before)
})

test('only explicit failures or blocks in this project seed a draft', () => {
  for (const ref of [undefined, { planId: 7 }, { planId: 7, caseId: 2 }, { planId: 7, run: 3 },
    { ...link, caseId: 3 }, { ...link, planId: 9 },
    ...[0, 2, 4, 5, 6, -1, 1.5, '3'].map((run) => ({ ...link, run }))]) {
    assert.equal(runEvidence(project(), ref), undefined)
  }
  assert.equal(runEvidence({ id: 6 }, link), undefined)
  const blocked = runEvidence(project(), { ...link, run: 1 })
  assert.equal(blocked.fields.description, '执行结果：受阻\n执行备注：帐号锁定')
  assert.match(blocked.fields.steps, /计划步骤：\n1\. 打开订单\n计划预期 1：显示列表/)
  assert.doesNotMatch(blocked.fields.steps, /实际结果|金额显示为空|仅离线环境复现/)
})

test('unavailable or misaligned versions retain actuals but never borrow instructions or expected results', () => {
  for (const snapshot of [undefined, { ...source, version: 3 }, { ...source, steps: source.steps.slice(1) }]) {
    const evidence = runEvidence(project({ ...item, source: snapshot }), link)
    assert.equal(evidence.version, 2)
    assert.equal(evidence.fields.steps, undefined)
    assert.match(evidence.fields.description, /实际结果：金额显示为空/)
    assert.doesNotMatch(evidence.fields.description, /预期结果|库维护说明|列表正常/)
  }
})

test('unversioned cases, historical summaries and missing attempts stay distinct', () => {
  const manual = { ...item, source: undefined, history: [{ result: 4, executor: 12, executed: 300 }] }
  const first = { ...link, run: 1 }
  const { fields } = runEvidence(project(manual), first)
  assert.equal(fields.description, '执行结果：失败')
  assert.equal(fields.steps, undefined)
  const old = { ...item, result: 3, history: [], executor: 6, executed: 123 }
  const summary = runEvidence(project(old), first)
  assert.equal(summary.legacy, true)
  assert.equal(summary.version, undefined)
  assert.equal(summary.fields.description, '旧版摘要：受阻')
  assert.equal(summary.fields.steps, undefined)
  assert.equal(runEvidence(project({ ...old, executed: undefined }), first), undefined)
  assert.equal(runEvidence(project({ ...old, executor: undefined }), first), undefined)
  assert.equal(runEvidence(project(old), link), undefined)
})

test('omit blank actuals and avoid repeating an actual as an execution note', () => {
  const stepResults = failed.stepResults.map((s) => s.result === 3 ? { ...s, actual: '   ' } : s)
  const run = { ...failed, stepResults, note: ' 金额显示为空 ' }
  const { fields } = runEvidence(project({ ...item, history: [run] }), { ...link, run: 1 })
  assert.doesNotMatch(fields.description, /执行备注|未填写/)
  assert.equal(fields.description.match(/实际结果/g).length, 1)
  assert.match(fields.description, /步骤 3 · 受阻\n预期结果：下载文件$/)
})

test('clear and restore only touch original values and empty fields, preserving links and manual edits', () => {
  const { fields } = runEvidence(project(), link)
  const draft = { ...fields, title: '新的描述性标题', testLinks: [link], owner: 3, category: '功能问题' }
  const action = evidenceAction(draft, fields)
  assert.deepEqual(action, { clear: true, patch: { description: '', steps: '' } })
  const cleared = { ...draft, ...action.patch, steps: '手工补充' }
  const restore = evidenceAction(cleared, fields)
  assert.deepEqual(restore, { clear: false, patch: { description: fields.description } })
  assert.deepEqual({ ...cleared, ...restore.patch }, { ...draft, steps: '手工补充' })
  assert.equal(evidenceAction({ ...cleared, description: '已有草稿' }, fields), undefined)
})

test('UTF-16 field limits preserve the final failure, note and GSX-specific title budget', () => {
  const long = '𠮷'.repeat(500)
  const large = {
    ...item, title: long.slice(0, 256),
    source: {
      ...source, precondition: long.repeat(2),
      steps: Array.from({ length: 50 }, () => ({ description: long, expected: long })),
    },
    history: [{
      ...failed, stepResults: Array.from({ length: 50 }, () => ({ result: 4, actual: long })),
    }],
  }
  for (const defectProfile of [undefined, 'gsx']) {
    const { fields } = runEvidence({ ...project(large), defectProfile }, { ...link, run: 1 })
    assert.ok(fields.title.length <= (defectProfile ? 255 : 120))
    if (defectProfile) assert.ok(fields.title.length > 120)
    assert.ok(fields.description.length <= 5000)
    assert.ok(fields.steps.length <= 2000)
    assert.match(fields.steps, /步骤 50：𠮷/)
    assert.match(fields.description, /步骤 50 · 失败\n预期结果：𠮷.*\n实际结果：𠮷/)
    assert.match(fields.description, /执行备注：仅离线环境复现/)
    assert.ok(Object.values(fields).every((s) => s.isWellFormed()))
    assert.deepEqual(Object.keys(fields).sort(), ['description', 'steps', 'title'])
  }
})
