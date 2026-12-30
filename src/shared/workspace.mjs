import { canAccept, canAssignOwners, canCollaborate, canIssue, canWriteIssues } from './permissions.mjs'
import { allowsDefectTransition, defectWorkflows } from './defect-workflow.mjs'
import { hasSubmittedPlan } from './verification-plan.mjs'
export { roles } from './permissions.mjs'

/** @typedef {import('./workspace-types.js').WorkflowKey} WorkflowKey */
// v1 storage reserves 0/1/2 for intake, active work and verification; 3 is the
// local acceptance gate. Template display order must never renumber saved rows.
const base = ['submitted', 'in_progress', 'fixed']
const rest = ['rejected', 'suspended']
const eightKeys = [...base, 'closed', 'reopened', 'released', ...rest]
const kanbanKeys = [...base, 'released', 'reopened', ...rest]
const templates = Object.values(defectWorkflows).map((template) => {
  const keys = template.key === 'legacy' ? template.states.map((s) => s.key)
    : template.key === 'kanban' ? kanbanKeys : eightKeys
  const ordered = keys.map((key) => {
    const state = template.states.find((s) => s.key === key)
    if (!state) throw Error('缺陷流程配置缺少状态：' + key)
    return state
  })
  const labels = ordered.map((s) => s.label)
  const transitions = ordered.map(({ next }) => next.map((key) => keys.indexOf(key)))
  Object.freeze(labels)
  transitions.forEach((row) => Object.freeze(row))
  Object.freeze(transitions)
  return { ...template, keys, labels, transitions }
})
/** @param {WorkflowKey} [workflow] */
function lookup(workflow = 'legacy') {
  return templates.find((t) => t.key === workflow)
}
/** @param {WorkflowKey} [workflow] */
export const statesFor = (workflow) => lookup(workflow)?.labels ?? []
/** @param {WorkflowKey} [workflow] */
export const transitionsFor = (workflow) => lookup(workflow)?.transitions ?? []
export const states = statesFor()
export const transitions = transitionsFor()
export const actions = ['开始处理', '提交验证', '确认验收', '重新打开', '恢复处理']
/** @param {WorkflowKey} [workflow] */
export const suspensionState = (workflow) => lookup(workflow)?.keys.indexOf('suspended') ?? -1
export const priorities = ['紧急', '高', '中', '低']
export const modules = [
  '订单管理',
  '用户中心',
  '支付系统',
  '商品管理',
  '购物车',
  '营销活动',
  '数据报表',
  '系统设置',
]
export const versions = ['v2.5.0', 'v2.4.1', 'v2.4.0']
export const environments = ['生产环境', '测试环境', '预发布环境', '开发环境']
const gsxPriorities = ['最高', '高', '中', '低', '最低']
const gsxEnvironments = ['生产环境', '测试环境', '预生产环境', '注册环境']
Object.freeze(gsxPriorities)
Object.freeze(gsxEnvironments)
/** @param {'gsx'} [profile] */
export const prioritiesFor = (profile) => profile === 'gsx' ? gsxPriorities : priorities
/** @param {'gsx'} [profile] */
export const environmentsFor = (profile) => profile === 'gsx' ? gsxEnvironments : environments
// Compatibility names for the original numeric issue tags.
export { legacyNames as tags } from './issue-tags.mjs'
export const issueKey = (id) => 'SIB-' + id
export const acceptanceState = 3
export const flowNoteLimit = 500
/** @param {WorkflowKey} [workflow] */
export function workflowPath(workflow) {
  const release = lookup(workflow)?.keys.indexOf('released') ?? -1
  return [0, 1, 2, ...(release > acceptanceState ? [release] : []), acceptanceState]
}
export const moveMessages = {
  workflow: '无法移至此状态，请检查处理流程',
  permission: '当前角色或项目权限不允许验收该缺陷',
  assignment: '当前无权限修改负责人',
  transition: '当前无权执行此状态变更',
  plan: '请先提交验证方案，再确认验收',
}

/** @returns {import('./workspace-types.js').IssueAction} */
function transitionAction(from, to) {
  switch (to) {
    case 'pending': return from === 'closed' ? 'reopen' : 'return'
    case 'in_progress': return from === 'fixed' || from === 'awaiting_verification' ? 'return' : 'progress'
    case 'fixed': case 'awaiting_verification': return 'resolve'
    case 'submitted': case 'reopened': return 'reopen'
    case 'rejected': return 'reject'
    case 'suspended': return 'suspend'
    case 'released': return 'release'
    default: throw Error('未知缺陷目标状态：' + to)
  }
}

/** @returns {keyof typeof moveMessages | undefined} */
export const moveBlocker = (issue, state, user) => {
  const flow = lookup(issue?.workflow)
  if (!flow || !Number.isInteger(issue?.state) || !Number.isInteger(state) ||
      !(issue.project === undefined ? canCollaborate(user) : canWriteIssues(user, issue.project)) ||
      !allowsDefectTransition(flow.key, flow.version, flow.keys[issue.state], flow.keys[state])) return 'workflow'
  // Exiting acceptance in an eight-state workflow also requires the destination action.
  if (issue.state === acceptanceState && !canIssue(user, 'reopen', issue)) return 'transition'
  if (state !== acceptanceState && !canIssue(user, transitionAction(flow.keys[issue.state], flow.keys[state]), issue))
    return 'transition'
  if (state === 1 && issue.owner === 0 && !canAssignOwners(user, issue)) return 'assignment'
  if (state !== acceptanceState) return
  if (!canAccept(user, issue)) return 'permission'
  if (!hasSubmittedPlan(issue)) return 'plan'
}
export const canMove = (issue, state, user) => !moveBlocker(issue, state, user)
