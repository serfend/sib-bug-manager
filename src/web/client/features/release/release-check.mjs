// @ts-check
/** @import { Issue, Project, TestBaseline, TestCase, TestPlan } from '../../../../shared/workspace-types.js' */
/** @typedef {{ plan: TestPlan; item: TestCase; priority?: number }} CaseEntry */
import { versionOrder, versionsFor } from '../../../../shared/project-versions.mjs'
import { releaseRisk } from '../analytics/analytics.mjs'

/** @template {{ id: number }} T @param {T[]} rows */
function distinct(rows) {
  return new Map(rows.map((row) => [row.id, row])).values()
}

/** @param {TestBaseline} baseline @param {TestPlan | undefined} plan */
function review(baseline, plan) {
  const decisions = new Map(baseline.decisions.map((d) => [d.sourceId, d.result]))
  let pending = 0
  let rejected = 0
  for (const item of distinct(baseline.items)) {
    const result = decisions.get(item.id)
    if (result === '驳回') rejected++
    else if (result !== '通过') pending++
  }
  const finishing = !pending && baseline.completed == null
  return { baseline, plan, pending, rejected, finishing }
}

function bucket() {
  /** @type {Issue[]} */
  const issues = []
  /** @type {{ plan: TestPlan; total: number; passed: number }[]} */
  const plans = []
  /** @type {ReturnType<typeof review>[]} */
  const reviews = []
  /** @type {Record<'critical' | 'failed' | 'blocked' | 'untested' | 'skipped', CaseEntry[]>} */
  const cases = { critical: [], failed: [], blocked: [], untested: [], skipped: [] }
  return { issues, plans, reviews, ...cases, total: 0, passed: 0, empty: 0, pending: 0, rejected: 0, finishing: 0 }
}

/** @param {ReturnType<typeof bucket>} group @param {TestPlan} plan */
function addPlan(group, plan) {
  let total = 0
  let passed = 0
  // A case belongs to a plan, not to a library ID, defect link or execution attempt.
  for (const item of distinct(plan.cases)) {
    total++
    if (item.result === 1) {
      passed++
      continue
    }
    const priority = item.priority ?? item.source?.importance
    const entry = { plan, item, priority }
    if (item.result === 4) group.failed.push(entry)
    else if (item.result === 3) group.blocked.push(entry)
    else if (item.result === 2) group.skipped.push(entry)
    else if (priority === 0 || priority === 1) group.critical.push(entry)
    else group.untested.push(entry)
  }
  group.plans.push({ plan, total, passed })
  if (!total) group.empty++
  group.total += total
  group.passed += passed
}

/** @param {ReturnType<typeof bucket>} group @param {string} defectRisk */
function signal(group, defectRisk) {
  if (defectRisk === 'blocked' || group.failed.length || group.blocked.length || group.rejected) return 'blocked'
  if (defectRisk === 'review' || group.passed < group.total || group.pending || group.finishing) return 'review'
  if (defectRisk === 'empty' || !group.total || group.empty) return 'empty'
  return 'clear'
}

/** Only use the current authorized project snapshot. @param {Project} project @param {Issue[]} issues */
export function releaseChecks(project, issues) {
  const catalog = versionsFor(project.versionCatalog)
  const groups = catalog.items.map(bucket)
  const unbound = bucket()
  /** @param {number | null | undefined} version */
  function byVersion(version) {
    return version != null && Number.isInteger(version) ? groups[version] ?? unbound : unbound
  }
  const independent = issues.filter((item) => item.project === project.id && !item.duplicateOf)
  for (const issue of distinct(independent)) {
    byVersion(issue.version).issues.push(issue)
  }
  const plans = new Map((project.testPlans ?? []).map((plan) => [plan.id, plan]))
  for (const plan of plans.values()) addPlan(byVersion(plan.details?.targetVersion), plan)
  for (const baseline of distinct(project.baselines ?? [])) {
    const plan = plans.get(baseline.planId)
    const group = byVersion(plan?.details?.targetVersion)
    const row = review(baseline, plan)
    group.reviews.push(row)
    group.pending += row.pending
    group.rejected += row.rejected
    if (row.finishing) group.finishing++
  }
  // Keep the source of a warning on the first page, ahead of successful baselines.
  for (const group of [...groups, unbound]) {
    group.reviews.sort((a, b) => b.rejected - a.rejected || b.pending - a.pending ||
      Number(b.finishing) - Number(a.finishing))
  }
  const releases = versionOrder(catalog).map((id) => {
    const group = groups[id]
    const { name, archived } = catalog.items[id]
    const report = releaseRisk(group.issues)
    return { id, version: name, archived, group, report, risk: signal(group, report.risk) }
  }).sort((a, b) => Number(!!a.archived) - Number(!!b.archived))
  return { releases, unbound }
}
