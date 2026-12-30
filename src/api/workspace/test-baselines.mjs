// @ts-check
/** @import { LibraryVersion, Member, Project, TestBaseline } from '../../shared/workspace-types.js' */
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
/** @typedef {Extract<Mutation, { kind: 'baseline' }>} BaselineChange */
import { canWriteBaselines, canWriteTests } from '../../shared/permissions.mjs'
import { check, valid } from './workspace-rules.mjs'

const target = ['kind', 'action', 'actor', 'project', 'rev']
const keys = {
  freeze: [...target, 'planId', 'name', 'description', 'reviewer'],
  decide: [...target, 'baselineId', 'sourceId', 'result', 'comment'],
  complete: [...target, 'baselineId'],
  plan: [...target, 'baselineId', 'name'],
}
const maxBytes = 2 * 1024 * 1024

/** @param {LibraryVersion} source @returns {LibraryVersion} */
function snapshot(source) {
  const { id, version, code, title, module, precondition, notes, steps, caseType, importance,
    automated, maintainer, author, updated } = source
  return {
    id, version, code, title, module, precondition, notes, caseType, importance,
    automated, maintainer, author, updated, steps: steps.map(({ description, expected }) => ({ description, expected })),
  }
}

/**
 * @param {Project} project
 * @param {Extract<BaselineChange, { action: 'freeze' }>} input
 * @param {Member[]} members
 * @param {number} owner
 * @param {number} time
 */
export function freeze(project, input, members, owner, time) {
  const plan = project.testPlans?.find((p) => p.id === input.planId)
  check(plan, '测试计划不存在', 404)
  check(plan.rev === input.rev, '测试计划已更新，请核对后重试', 409)
  check(plan.cases.length > 0 && plan.cases.length <= 500, '每条基线只能冻结 1 至 500 条库用例')
  const baselines = project.baselines ?? []
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  check(valid(name, 128) && !baselines.some((b) => b.name === name), '基线名称无效或已存在')
  check(typeof input.description === 'string' && input.description.length <= 1000, '基线说明最多 1000 字')
  const reviewer = members.find((m) => m.id === input.reviewer)
  check(reviewer && canWriteBaselines(reviewer, project.id), '评审人需要该项目的基线评审权限')
  /** @type {TestBaseline} */
  const baseline = {
    id: baselines.reduce((max, b) => Math.max(max, b.id), 0) + 1, rev: 1, name,
    description: input.description.trim(), planId: plan.id, planName: plan.name,
    owner, reviewer: reviewer.id, created: time, items: [], decisions: [],
  }
  // Bound UTF-8 bytes before building a potentially very large aggregate. Include array separators.
  let bytes = Buffer.byteLength(JSON.stringify(baseline))
  const seen = new Set()
  for (const { source } of plan.cases) {
    check(source, '计划包含手工用例，只能冻结全部由库用例组成的计划')
    check(!seen.has(source.id), '不能重复冻结同一库用例')
    seen.add(source.id)
    const item = snapshot(source)
    bytes += Buffer.byteLength(JSON.stringify(item)) + (baseline.items.length ? 1 : 0)
    check(bytes <= maxBytes, '基线内容超过 2 MB，请拆分计划后再冻结')
    baseline.items.push(item)
  }
  baselines.push(baseline)
  project.baselines = baselines
  return baseline.id
}

/** @param {Project} project @param {TestBaseline} baseline @param {string} name */
function createPlan(project, baseline, name) {
  check(baseline.completed !== undefined && baseline.decisions.length === baseline.items.length &&
    baseline.decisions.every((decision) => decision.result === '通过'), '仅已完成且全部通过的基线可以生成计划')
  const plans = project.testPlans ?? []
  check(valid(name, 256) && !plans.some((plan) => plan.name === name.trim()), '计划名称无效或已存在')
  const id = plans.reduce((max, plan) => Math.max(max, plan.id), 0) + 1
  const cases = baseline.items.map((source, index) => ({
    id: index + 1, code: source.code, title: source.title, module: source.module, result: 0, source: snapshot(source),
  }))
  plans.push({ id, name: name.trim(), rev: 1, cases })
  project.testPlans = plans
  return id
}

/**
 * @param {TestBaseline} baseline
 * @param {Extract<BaselineChange, { action: 'decide' | 'complete' }>} input
 * @param {number} time
 */
function review(baseline, input, time) {
  check(baseline.completed === undefined, '基线评审已完成')
  if (input.action === 'decide') {
    const { sourceId, result, comment } = input
    check(baseline.items.some((item) => item.id === sourceId), '用例不属于该基线')
    check(!baseline.decisions.some((decision) => decision.sourceId === sourceId), '该用例已有评审结论')
    check(result === '通过' || result === '驳回', '评审结论无效')
    check(typeof comment === 'string' && comment.length <= 1000, '评审意见最多 1000 字')
    check(result !== '驳回' || comment.trim(), '驳回时请填写评审意见')
    baseline.decisions.push({ sourceId, result, comment: comment.trim(), time, user: baseline.reviewer })
  } else {
    check(baseline.decisions.length === baseline.items.length, '请先评审全部用例')
    baseline.completed = time
  }
  baseline.rev++
  return baseline.id
}

/**
 * @param {WorkspaceWriter} repository
 * @param {BaselineChange} input
 * @param {Member} actor
 * @param {number} time
 */
export function updateBaseline(repository, input, actor, time) {
  const projects = repository.getProjects()
  const project = projects.find((p) => p.id === input.project)
  check(project && canWriteBaselines(actor, project.id), '项目不存在或无权修改基线', 403)
  check(input.action !== 'plan' || canWriteTests(actor, project.id), '无权修改测试计划', 403)
  check(typeof input.action === 'string' && Object.hasOwn(keys, input.action) &&
    Object.keys(input).every((key) => keys[input.action].includes(key)), '基线操作或字段无效')
  let id
  if (input.action === 'freeze') {
    id = freeze(project, input, repository.getMembers(), actor.id, time)
  } else {
    const baseline = project.baselines?.find((b) => b.id === input.baselineId)
    check(baseline, '测试基线不存在', 404)
    check(input.action === 'plan' || actor.id === baseline.reviewer, '仅指定评审人可提交或完成评审', 403)
    check(baseline.rev === input.rev, '测试基线已更新，请核对后重试', 409)
    id = input.action === 'plan' ? createPlan(project, baseline, input.name) : review(baseline, input, time)
  }
  repository.saveProjects(projects)
  return id
}
