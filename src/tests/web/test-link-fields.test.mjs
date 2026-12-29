import test from 'node:test'
import assert from 'node:assert/strict'
import { issueColumns } from '../../web/client/features/issues/columns.mjs'
import { matchesQuery, parseQuery } from '../../web/client/features/issues/query.mjs'
import { linkableRuns, sameTestLinks, testLinkError } from '../../web/client/features/issues/test-link-fields.mjs'

const first = { planId: 1, caseId: 1, run: 1 }
const later = { ...first, run: 3 }
const item = {
  id: 1, code: 'TC-01', result: 1, history: [
    { result: 4, executor: 2, executed: 100 },
    { result: 0, executor: 2, executed: 200 },
    { result: 1, executor: 3, executed: 300 },
  ],
}
const plans = [
  { id: 1, name: '回归计划', cases: [item, { id: 2, code: 'TC-02', result: 0 }] },
  { id: 2, name: '冒烟、补测', cases: [{ id: 1, code: 'TC-03', result: 0 }, { id: 2, code: 'TC-01', result: 0 }] },
]

test('draft equality normalizes old links and treats order and run changes as edits', () => {
  assert.ok(sameTestLinks({}, { testLinks: [] }))
  assert.ok(sameTestLinks({ testLink: first }, { testLinks: [{ ...first }] }))
  assert.ok(sameTestLinks({ testLink: first, testLinks: [first, later] }, { testLinks: [first, later] }))
  assert.ok(!sameTestLinks({ testLink: first }, { testLinks: [] }))
  assert.ok(!sameTestLinks({ testLink: first }, { testLinks: [later] }))
  assert.ok(!sameTestLinks({ testLinks: [first, later] }, { testLinks: [later, first] }))
})

test('only real executions can be selected, retaining original slots and legacy evidence', () => {
  assert.deepEqual(linkableRuns(item), [{ number: 1, run: item.history[0] }, { number: 3, run: item.history[2] }])
  const old = { id: 3, code: 'TC-OLD', result: 4, executor: 6, executed: 500 }
  assert.deepEqual(linkableRuns(old), [{
    number: 1, run: { result: 4, executor: 6, executed: 500, legacy: true },
  }])
  assert.equal(testLinkError([{ id: 8, cases: [old] }], [{ planId: 8, caseId: 3, run: 1 }]), '')
  for (const invalid of [{ planId: 9 }, { planId: 1, caseId: 99 }, { planId: 1, run: 1 },
    { ...first, run: 0 }, { ...first, run: 2 }, { ...first, run: 4 }]) {
    assert.ok(testLinkError(plans, [invalid]))
  }
})

test('plan-only, case-only and multiple rounds coexist; exact duplicates and 51 links fail', () => {
  const links = [{ planId: 1 }, { planId: 1, caseId: 1 }, first, later, { planId: 1, caseId: 2 }]
  assert.equal(testLinkError(plans, links), '')
  assert.match(testLinkError(plans, [...links, { ...later }]), /第 6 条测试关联与第 4 条重复/)
  const many = Array.from({ length: 51 }, (_, i) => ({ id: i + 1, cases: [] }))
  const refs = many.map(({ id }) => ({ planId: id }))
  assert.equal(testLinkError(many, refs.slice(0, 50)), '')
  assert.match(testLinkError(many, refs), /50/)
})

test('list, query and CSV share de-duplicated plan names and case codes in association order', () => {
  const columns = issueColumns([], plans)
  const issue = { testLink: first, testLinks: [
    first, later, { planId: 2 }, { planId: 2, caseId: 1 }, { planId: 1, caseId: 2 }, { planId: 2, caseId: 2 },
  ] }
  assert.deepEqual(columns.values(issue, 'plan'), ['回归计划', '冒烟、补测'])
  assert.deepEqual(columns.values(issue, 'caseCode'), ['TC-01', 'TC-03', 'TC-02'])
  assert.equal(columns.text(issue, 'plan'), '回归计划、冒烟、补测')
  assert.equal(columns.text(issue, 'caseCode'), 'TC-01、TC-03、TC-02')
  assert.equal(columns.text({ testLink: first }, 'caseCode'), 'TC-01')
  assert.equal(columns.text({ testLink: { planId: 1 } }, 'caseCode'), '')
  assert.equal(columns.text({ testLinks: [{ planId: 3, caseId: 1 }] }, 'plan'), '')
  assert.equal(columns.text({}, 'caseCode'), '')
})

test('query individual linked values without splitting names or merging adjacent codes', () => {
  const columns = issueColumns([], plans)
  const issue = { testLink: first, testLinks: [first, { planId: 2, caseId: 1 }] }
  const matches = (source, row = issue) => matchesQuery(parseQuery(source), (k) =>
    k === 'plan' || k === 'caseCode' ? columns.values(row, k) : columns.text(row, k))
  assert.ok(matches('所属计划 = "冒烟、补测" AND 用例编号 = tc-03'))
  assert.ok(matches('所属计划 ~ 补测 AND 用例编号 ~ 03'))
  assert.equal(matches('所属计划 = 补测'), false)
  assert.equal(matches('用例编号 != TC-03'), false)
  assert.equal(matches('所属计划 !~ 冒烟'), false)
  assert.equal(matches('用例编号 ~ "01、TC"'), false)
  assert.ok(matches('用例编号 = ""', { testLink: { planId: 1 } }))
  assert.ok(matches('所属计划 = "" AND 用例编号 = ""', {}))
})
