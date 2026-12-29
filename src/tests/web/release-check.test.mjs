import assert from 'node:assert/strict'
import test from 'node:test'
import { releaseChecks } from '../../web/client/features/release/release-check.mjs'

const plan = (id, targetVersion, cases = []) => ({
  id, name: '计划' + id, cases, details: { targetVersion, state: '已完成' },
})
const issue = { id: 11, version: 0, project: 8, priority: 0, state: 3 }
const pass = { id: 1, code: 'TC-1', priority: 0, result: 1, history: [{ result: 4 }, { result: 1 }] }
const baseline = {
  id: 2, planId: 1, planName: '冻结时的旧名称', items: [{ id: 3 }, { id: 4 }], decisions: [],
}

test('release grouping uses explicit indices, not linked plans, names, run versions or other projects', () => {
  const failed = { ...pass, result: 4, source: { id: 3, version: 2 } }
  const first = plan(1, 0, [pass])
  const project = { id: 8, testPlans: [
    first, plan(2, 1, [failed]), { id: 3, name: 'v2.5.0', cases: [failed] },
    plan(4, 99, [pass]), plan(5, '0', []),
  ], baselines: [baseline, { ...baseline, id: 3, planId: 3 }, { ...baseline, id: 4, planId: 9 }] }
  const linked = { ...issue, state: 0, testLinks: [{ planId: 1 }, { planId: 2, caseId: 1 }, { planId: 3 }] }
  const issues = [linked, linked, { ...linked, id: 12, project: 9 }, { ...issue, id: 13, version: -1 }]
  const snapshot = structuredClone({ project, issues })
  const { releases: [latest, older, empty], unbound } = releaseChecks(project, issues)
  assert.deepEqual(latest.report.blockers, [linked])
  assert.equal(latest.group.passed, 1)
  assert.equal(latest.group.pending, 2)
  assert.equal(latest.group.failed.length, 0)
  assert.equal(older.group.failed.length, 1)
  assert.equal(older.group.issues.length, 0)
  assert.equal(older.risk, 'blocked')
  assert.equal(empty.risk, 'empty')
  assert.deepEqual(unbound.plans.map((p) => p.plan.id), [3, 4, 5])
  assert.equal(unbound.failed.length, 1)
  assert.equal(unbound.pending, 4)
  assert.equal(unbound.reviews.at(-1).plan, undefined)
  assert.deepEqual(unbound.issues.map((i) => i.id), [13])
  assert.deepEqual({ project, issues }, snapshot)
  first.details.targetVersion = 1
  const [a, b] = releaseChecks(project, issues).releases
  assert.equal(a.group.pending, 0)
  assert.equal(a.report.blockers.length, 1)
  assert.equal(b.group.pending, 2)
  assert.equal(b.group.total, 2)
})

test('case results are exclusive per plan/case and prioritize explicit assignment over frozen importance', () => {
  const source = { id: 20, importance: 1 }
  const reset = { id: 2, source, result: 0, history: [{ result: 4 }, { result: 0 }] }
  const cases = [
    pass, reset, reset, { ...reset, id: 3, priority: 2 }, { ...reset, id: 4, source: undefined },
    { ...pass, id: 5, result: 3 }, { ...pass, id: 6, result: 2 }, { ...pass, id: 7, result: 4 },
  ]
  const second = plan(2, 0, [{ ...reset, priority: 0, source: { ...source, importance: 3 } }])
  const { group, risk } = releaseChecks({ id: 8, testPlans: [plan(1, 0, cases), second, second] }, [issue]).releases[0]
  assert.equal(group.total, 8)
  assert.equal(group.passed, 1)
  assert.deepEqual(group.critical.map((r) => [r.plan.id, r.item.id, r.priority]), [[1, 2, 1], [2, 2, 0]])
  assert.deepEqual(group.untested.map((r) => r.item.id), [3, 4])
  assert.deepEqual([group.failed.length, group.blocked.length, group.skipped.length], [1, 1, 1])
  assert.equal(risk, 'blocked')
})

test('unreviewed items, final confirmation and rejected items are separate even after completion', () => {
  const check = (...baselines) => releaseChecks({
    id: 8, testPlans: [plan(1, 0, [pass])], baselines,
  }, [issue]).releases[0]
  const yes = { sourceId: 3, result: '通过' }
  const no = { sourceId: 4, result: '驳回' }
  const partial = { ...baseline, decisions: [yes, yes, { sourceId: 9, result: '通过' }] }
  const ready = { ...baseline, id: 3, decisions: [yes, { ...no, result: '通过' }] }
  const review = check(ready, partial, partial)
  assert.equal(review.risk, 'review')
  assert.equal(review.group.pending, 1)
  assert.equal(review.group.finishing, 1)
  assert.equal(review.group.reviews.length, 2)
  assert.equal(review.group.reviews[0].baseline.id, partial.id)
  assert.equal(check(ready).risk, 'review')
  assert.equal(check({ ...ready, completed: 5 }).risk, 'clear')
  const rejected = check({ ...baseline, decisions: [yes, no], completed: 5 })
  assert.equal(rejected.risk, 'blocked')
  assert.equal(rejected.group.rejected, 1)
  assert.equal(rejected.group.pending, 0)
  assert.equal(rejected.group.finishing, 0)
})

test('missing evidence never clears a release, including one empty plan next to a passing plan', () => {
  const risk = (testPlans, issues = [issue]) => releaseChecks({ id: 8, testPlans }, issues).releases[0].risk
  const good = plan(1, 0, [pass])
  assert.equal(risk(undefined, []), 'empty')
  assert.equal(risk(undefined), 'empty')
  assert.equal(risk([good], []), 'empty')
  assert.equal(risk([good, plan(2, 0)]), 'empty')
  assert.equal(risk([good]), 'clear')
  assert.equal(risk([good], [{ ...issue, state: 4, priority: 4 }]), 'review')
  assert.equal(risk([good], [{ ...issue, state: 2 }]), 'blocked')
  for (const [result, expected] of [[0, 'review'], [2, 'review'], [3, 'blocked'], [4, 'blocked']]) {
    assert.equal(risk([plan(2, 0, [{ ...pass, result }])]), expected)
  }
})

test('a merged source does not inflate a release denominator or move a blocker to the primary version', () => {
  const source = { ...issue, id: 20, version: 1, state: 0 }
  const merged = releaseChecks({ id: 8 }, [issue, { ...source, duplicateOf: issue.id }])
  assert.equal(merged.releases[0].group.issues.length, 1)
  assert.equal(merged.releases[1].group.issues.length, 0)
  assert.equal(merged.releases[1].risk, 'empty')
  const restored = releaseChecks({ id: 8 }, [issue, source])
  assert.deepEqual(restored.releases[1].report.blockers, [source])
})
