// @ts-check
/** @import { CaseRun, Member, StepResult, TestCase, TestPlan, TestPlanDetails } from '../../shared/workspace-types.js' */
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
/** @typedef {Pick<TestCase, 'assignee' | 'priority'>} Assignment */
import { caseHistory, caseResults, validDate } from '../../shared/defect-fields.mjs'
import { canWriteTests } from '../../shared/permissions.mjs'
import { priorities } from '../../shared/workspace.mjs'
import { versionsFor } from '../../shared/project-versions.mjs'
import { check, valid } from './workspace-rules.mjs'

const planTarget = ['kind', 'action', 'actor', 'project', 'planId', 'rev']
const saveKeys = [...planTarget, 'caseId', 'fields']
const executeKeys = [...planTarget, 'caseId', 'result', 'note', 'stepResults']
const bulkKeys = [...planTarget, 'caseIds', 'patch']
const bulkFields = ['assignee', 'priority', 'result', 'note']
const caseFields = ['code', 'title', 'module', 'assignee', 'priority']
const planFields = ['category', 'targetVersion', 'owner', 'state', 'startDate', 'dueDate', 'actualEnd', 'summary', 'body']

/**
 * @param {Pick<WorkspaceWriter, 'getMembers'>} repository
 * @param {import('../../shared/workspace-types.js').Project} project
 * @param {TestPlanDetails | undefined} details
 * @param {boolean} copy
 * @param {number | null} [previousVersion]
 * @returns {TestPlanDetails}
 */
export function planDetails(repository, project, details, copy, previousVersion) {
  check(details && typeof details === 'object' && !Array.isArray(details) &&
    Object.keys(details).every((key) => planFields.includes(key)), '计划属性无效')
  const { category, owner, state, startDate, dueDate, actualEnd, summary, body = '' } = details
  const { targetVersion = previousVersion } = details
  if (targetVersion != null) {
    const version = versionsFor(project.versionCatalog).items[targetVersion]
    check(Number.isInteger(targetVersion) && version && (!version.archived || targetVersion === previousVersion),
      '计划目标版本无效或已归档')
  }
  check(['普通测试', '迭代测试', '发布测试'].includes(category), '计划分类无效')
  check(['未开始', '进行中', '已完成'].includes(state), '计划状态无效')
  check([startDate, dueDate, actualEnd].every((date) =>
    typeof date === 'string' && (!date || validDate(date))), '计划日期无效')
  check(!startDate || !dueDate || startDate <= dueDate, '计划结束日期不能早于开始日期')
  check(copy || !startDate || !actualEnd || startDate <= actualEnd, '实际结束日期不能早于开始日期')
  check(typeof summary === 'string' && summary.length <= 2000, '测试总结不能超过 2000 字')
  check(typeof body === 'string' && body.length <= 12000, '计划正文不能超过 12000 字')
  const member = repository.getMembers().find((m) => m.id === owner)
  check(member && canWriteTests(member, project.id), '负责人需要该项目的协作权限')
  return {
    category, owner, startDate, dueDate, state: copy ? '未开始' : state,
    ...(body.trim() && { body: body.trim() }),
    ...(targetVersion != null && { targetVersion }),
    actualEnd: copy ? '' : actualEnd, summary: copy ? '' : summary.trim(),
  }
}

/** @param {TestCase} item @returns {TestCase} */
function copyCase({ id, code, title, module, priority, assignee, source }) {
  // Copy only planning data. Run evidence and links belong to the original plan.
  return {
    id, code, title, module, result: 0,
    ...(priority != null && { priority }), ...(assignee != null && { assignee }),
    ...(source && { source: structuredClone(source) }),
  }
}

/** @param {WorkspaceWriter} repository @param {number} project @param {Assignment} assignment */
function validateAssignment(repository, project, { assignee, priority }) {
  if (assignee != null) {
    const member = repository.getMembers().find((m) => m.id === assignee)
    check(member && canWriteTests(member, project), '指派人需要该项目的协作权限')
  }
  if (priority != null) check(Number.isInteger(priority) && priorities[priority], '用例优先级无效')
}

/** @param {TestCase} target @param {Assignment} assignment */
function assign(target, { assignee, priority }) {
  if (assignee === null) delete target.assignee
  else if (assignee !== undefined) target.assignee = assignee
  if (priority === null) delete target.priority
  else if (priority !== undefined) target.priority = priority
}

/**
 * @param {WorkspaceWriter} repository
 * @param {number} project
 * @param {TestPlan} plan
 * @param {Extract<Mutation, { action: 'saveCase' }>} input
 */
function saveCase(repository, project, plan, input) {
  const { fields, caseId } = input
  const item = plan.cases.find((c) => c.id === caseId)
  check(caseId === undefined || item, '用例不存在')
  const source = item?.source
  validateCaseText(fields, !!source)
  check(Object.keys(fields).every((key) => caseFields.includes(key)), '用例字段无效')
  if (source) {
    check(fields.code === source.code && fields.title === source.title && fields.module === source.module,
      '库用例在计划中只能修改指派人和优先级')
  }
  const code = fields.code.trim()
  check(!plan.cases.some((c) => c !== item && c.code.toLowerCase() === code.toLowerCase()),
    '计划中已有相同的用例编号')
  validateAssignment(repository, project, fields)

  /** @type {TestCase} */
  const target = item?.source ? item : Object.assign(item ?? { id: plan.cases.length + 1, result: 0 },
    { code, title: fields.title.trim(), module: fields.module.trim() })
  assign(target, fields)
  if (!item) plan.cases.push(target)
}

/** @param {Pick<TestCase, 'code' | 'title' | 'module'>} fields @param {boolean} source */
export function validateCaseText(fields, source) {
  check(fields && valid(fields.title, source ? 256 : 120) && valid(fields.code, 40) &&
    typeof fields.module === 'string' && fields.module.length <= (source ? 128 : 64), '用例信息不完整或超长')
}

/** @param {TestCase} item @param {Pick<CaseRun, 'result' | 'stepResults'>} input */
export function validateSteps(item, { result, stepResults }) {
  if (stepResults === undefined) return
  check(item.source && result !== 0, '仅库用例的非重置执行可提交步骤')
  check(Array.isArray(stepResults) && stepResults.length === item.source.steps.length, '步骤数量与计划版本不符')
  const steps = Array.from(stepResults, (step) => {
    check(step && typeof step === 'object' && !Array.isArray(step) &&
      Object.keys(step).every((key) => key === 'actual' || key === 'result') &&
      typeof step.actual === 'string' && step.actual.length <= 1000 &&
      Number.isInteger(step.result) && caseResults[step.result], '步骤实际结果或结论无效')
    return { result: step.result, actual: step.actual }
  })
  // Failure outranks blocked, then skipped. A pass requires every step.
  const highest = Math.max(...steps.map((step) => step.result))
  check(result === highest && (result !== 1 || steps.every((step) => step.result === 1)),
    '执行结果与步骤结论不一致')
  return steps
}

/**
 * @param {TestPlan} plan
 * @param {TestCase[]} items
 * @param {Pick<CaseRun, 'result' | 'note'>} input
 * @param {Member} actor
 * @param {number} time
 * @param {StepResult[]} [stepResults]
 */
function executeCases(plan, items, input, actor, time, stepResults) {
  check(Number.isInteger(input.result) && caseResults[input.result], '用例或执行结果无效')
  check(input.note === undefined || typeof input.note === 'string', '执行备注必须是文本')
  const note = input.note?.trim()
  check(!note || note.length <= 500, '执行备注不能超过 500 字')
  if (input.result !== 0 && plan.details?.state === '未开始' &&
    !plan.cases.some((c) => c.result || c.history?.some((run) => run.result))) plan.details.state = '进行中'
  for (const item of items) {
    item.history = caseHistory(item)
    item.history.push({
      result: input.result, executor: actor.id, executed: time, ...(note && { note }),
      ...(item.source && { version: item.source.version }),
      ...(stepResults && { stepResults }),
    })
    item.result = input.result
    if (item.result) {
      item.executor = actor.id
      item.executed = time
    } else {
      delete item.executor
      delete item.executed
    }
  }
}

/**
 * @param {WorkspaceWriter} repository
 * @param {number} project
 * @param {TestPlan} plan
 * @param {Extract<Mutation, { action: 'bulk' }>} input
 * @param {Member} actor
 * @param {number} time
 */
function bulkCases(repository, project, plan, { caseIds, patch }, actor, time) {
  check(Array.isArray(caseIds) && caseIds.length && caseIds.length <= plan.cases.length &&
    caseIds.every((id) => Number.isSafeInteger(id) && id > 0), '请选择有效的计划用例')
  const ids = new Set(caseIds)
  check(ids.size === caseIds.length, '不能重复提交同一用例')
  const items = plan.cases.filter((item) => ids.has(item.id))
  check(items.length === ids.size, '部分用例不在当前计划中')
  check(patch && typeof patch === 'object' && !Array.isArray(patch) &&
    Object.keys(patch).every((key) => bulkFields.includes(key)), '批量用例字段无效')
  const { assignee, priority, result, note } = patch
  check(assignee !== undefined || priority !== undefined || result !== undefined, '请选择批量操作')
  check(note === undefined || result !== undefined, '执行备注需要同时提交执行结果')
  validateAssignment(repository, project, patch)
  // No step evidence is implied by a shared outcome. Each run uses its own frozen version.
  if (result !== undefined) executeCases(plan, items, { result, note }, actor, time)
  for (const item of items) assign(item, patch)
}

/**
 * @param {WorkspaceWriter} repository
 * @param {Extract<Mutation, { kind: 'testPlan' }>} input
 * @param {Member} actor
 * @param {number} time
 */
export function updateTestPlan(repository, input, actor, time) {
  const projects = repository.getProjects()
  const project = projects.find((p) => p.id === input.project)
  check(project && canWriteTests(actor, project.id), '项目不存在或无权修改测试计划', 403)
  const plans = project.testPlans ??= []
  const plan = input.action === 'create' ? undefined : plans.find((p) => p.id === input.planId)
  if (input.action !== 'create') {
    check(plan, '测试计划不存在', 404)
    check(input.rev === plan.rev, '测试计划已更新，请核对后重试', 409)
  }
  if (input.action === 'create' || input.action === 'copy' || input.action === 'settings' || input.action === 'rename') {
    const { name } = input
    const copy = input.action === 'copy'
    check(valid(name, 256) && !plans.some((p) => (copy || p !== plan) && p.name === name.trim()), '计划名称无效或已存在')
    const details = input.action === 'rename' || (input.action === 'create' && input.details === undefined)
      ? undefined : planDetails(repository, project, input.details, copy,
        input.action === 'settings' ? plan?.details?.targetVersion : undefined)
    // Clients predating plan documents omit the body on metadata updates.
    if (details && input.action !== 'rename' && input.details?.body === undefined && plan?.details?.body)
      details.body = plan.details.body
    if (!plan || copy) {
      const id = plans.reduce((max, p) => Math.max(max, p.id), 0) + 1
      plans.push({ id, name: name.trim(), rev: 1, cases: plan?.cases.map(copyCase) ?? [], ...(details && { details }) })
      repository.saveProjects(projects)
      return id
    }
    plan.name = name.trim()
    if (details) plan.details = details
  } else {
    check(plan)
    const keys = input.action === 'saveCase' ? saveKeys : input.action === 'bulk' ? bulkKeys : executeKeys
    check(Object.keys(input).every((key) => keys.includes(key)), '用例提交字段无效')
    if (input.action === 'saveCase') {
      saveCase(repository, project.id, plan, input)
    } else if (input.action === 'bulk') {
      bulkCases(repository, project.id, plan, input, actor, time)
    } else {
      const item = plan.cases.find((c) => c.id === input.caseId)
      check(input.action === 'execute' && item, '用例或执行结果无效')
      executeCases(plan, [item], input, actor, time, validateSteps(item, input))
    }
  }
  plan.rev++
  repository.saveProjects(projects)
  return plan.id
}

