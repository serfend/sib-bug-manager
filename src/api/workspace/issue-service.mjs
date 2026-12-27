// @ts-check
/** @import { Activity, Issue, IssueFields, Member } from '../../shared/workspace-types.js' */
/** @import { IssueMutation, MutationContext, WorkspaceWriter } from './repository.js' */
import { states, priorities, modules, versions, tags, environments, canMove } from '../../shared/workspace.mjs'
import { productModelError, productModelText } from '../../shared/product-model.mjs'
import { canCollaborate } from '../../shared/permissions.mjs'
import { check, hasAccess, valid } from './workspace-rules.mjs'
import { archivePlan } from './archive-plan.mjs'
import { applySampleChange, sampleChangeAction } from './sample-change.mjs'

export const maxIssueTargets = 100
const options = {
  state: states,
  priority: priorities,
  module: modules,
  version: versions,
  environment: environments,
}
/** @satisfies {Record<keyof IssueFields, string>} */
const labels = {
  title: '标题',
  description: '描述',
  sampleChange: '样品变更与验证',
  owner: '负责人',
  state: '状态',
  priority: '优先级',
  module: '模块',
  version: '版本',
  productModel: '产品型号',
  environment: '环境',
  tags: '标签',
}

/** @param {string} field @returns {field is keyof IssueFields} */
const editable = (field) => Object.hasOwn(labels, field)

/**
 * @param {Issue} issue
 * @param {IssueFields} fields
 * @param {Member[]} members
 * @param {Member} actor
 */
function applyFields(issue, fields, members, actor) {
  const changes = []
  const previousState = issue.state
  for (const [field, value] of Object.entries(fields)) {
    check(editable(field))
    if (field === 'productModel') {
      const error = productModelError(value)
      check(!error, error)
      const model = productModelText(value)
      if (model === productModelText(issue.productModel)) continue
      if (model) issue.productModel = model
      else delete issue.productModel
      // Legacy analytics splits compound state changes on Chinese commas.
      const caption = model.replaceAll('，', ',')
      changes.push(model ? '将' + labels[field] + '修改为 ' + caption : '清空了' + labels[field])
      continue
    }
    if (field === 'sampleChange') {
      const action = applySampleChange(issue, fields.sampleChange)
      if (action) changes.push(action)
      continue
    }
    let display
    if (field === 'title' || field === 'description') {
      check(field === 'title' ? valid(value, 120) : typeof value === 'string' && value.length <= 5000)
    } else if (field === 'owner') {
      const owner = members.find((m) => m.id === value && hasAccess(m, issue.project))
      check(value === 0 || (owner && canCollaborate(owner)), '负责人需要该项目的协作权限')
      display = owner?.name || '未分配'
    } else if (field === 'tags') {
      check(
        Array.isArray(value) &&
          value.length <= tags.length &&
          value.every((id) => Number.isInteger(id) && tags[id]),
      )
      display = [...new Set(value)].map((id) => tags[id]).join('、') || '无'
    } else {
      check(typeof value === 'number' && Number.isInteger(value) && options[field][value])
      display = field === 'priority' ? 'P' + value : options[field][value]
    }
    if (JSON.stringify(issue[field]) === JSON.stringify(value)) continue
    if (field === 'state') {
      check(canMove(issue, value, actor), '无法进行此状态变更，请检查流程与验收权限', 403)
      if (issue.state === 2 && value === 1) display += '（验证未通过）'
      if (issue.state === 3) display += '（重新打开）'
    }
    Object.assign(issue, { [field]: value })
    changes.push('将' + labels[field] + '修改' + (display ? '为 ' + display : ''))
  }
  const reopened = previousState === 3 && issue.state === 0
  const started = previousState !== 1 && issue.state === 1
  if ((reopened || started) && issue.owner) {
    const owner = members.find((m) => m.id === issue.owner)
    if (!owner || !hasAccess(owner, issue.project) || !canCollaborate(owner)) {
      issue.owner = 0
      if (reopened) changes.push('将负责人修改为 未分配（原负责人已无项目协作权限）')
    }
  }
  if (issue.state === 1 && !issue.owner) {
    check(fields.state === 1, '处理中的缺陷需要负责人')
    issue.owner = actor.id
    changes.push('领取了缺陷')
  }
  return changes.join('，')
}

/**
 * @param {WorkspaceWriter} repository
 * @param {Extract<IssueMutation, { kind: 'create' }>} input
 * @param {MutationContext} context
 */
function createIssue(repository, { project, fields }, { user, members, time, events }) {
  check(typeof project === 'number')
  check(hasAccess(user, project), '无权访问该项目', 403)
  check(repository.getProjects().some((p) => p.id === project) && fields && fields.title && !fields.state)
  /** @type {Issue} */
  const issue = {
    id: repository.nextIssueId(),
    project,
    title: '',
    reporter: user.id,
    owner: 0,
    state: 0,
    priority: 2,
    description: '',
    module: 0,
    version: 0,
    environment: 1,
    tags: [],
    followers: [user.id],
    created: time,
    updated: time,
    rev: 1,
    history: [{ user: user.id, time, action: '创建了缺陷' }],
  }
  applyFields(issue, fields, members, user)
  if (issue.sampleChange) issue.history[0].action += '，' + sampleChangeAction(undefined, issue.sampleChange)
  if (issue.owner) issue.history[0].assignedTo = issue.owner
  repository.saveIssue(issue)
  events?.push({
    id: issue.id, project, rev: issue.rev, created: true, assignment: issue.owner ? 'assign' : undefined,
  })
  return issue.id
}

/**
 * @param {Issue} issue
 * @param {IssueFields} fields
 * @param {MutationContext} context
 */
function editIssue(issue, fields, { user, members, time, events }) {
  check(fields && typeof fields === 'object')
  const { owner, state } = issue
  const action = applyFields(issue, fields, members, user)
  if (!action) return false

  issue.rev++
  /** @type {Activity} */
  const entry = { user: user.id, time, action }
  if (issue.owner && issue.owner !== owner) entry.assignedTo = issue.owner
  if (issue.state !== state) {
    entry.fromState = state
    entry.toState = issue.state
  }
  issue.history.push(entry)
  if (events && (issue.owner !== owner || issue.state !== state)) {
    events.push({
      id: issue.id, project: issue.project, rev: issue.rev,
      assignment: issue.owner === owner ? undefined : issue.owner ? 'assign' : 'unassign',
      fromState: entry.fromState, toState: entry.toState,
    })
  }
  return true
}

/**
 * The workspace transaction spans all targets, including permission and revision checks.
 * @param {WorkspaceWriter} repository
 * @param {IssueMutation} input
 * @param {MutationContext} context
 */
export function mutateIssues(repository, input, context) {
  const { user, time } = context
  const { kind } = input
  if (kind === 'create') return createIssue(repository, input, context)
  const { targets } = input
  check(
    ['edit', 'archivePlan', 'comment', 'watch'].includes(kind) &&
      Array.isArray(targets) &&
      targets.length &&
      targets.length <= maxIssueTargets,
  )
  if (kind === 'archivePlan') check(targets.length === 1, '一次只能归档一个缺陷的验证方案')
  const ids = new Set()
  for (const target of targets) {
    const id = target?.id
    check(Number.isSafeInteger(id) && id > 0, '缺陷编号无效')
    check(!ids.has(id), '同一次提交中的缺陷编号不能重复')
    ids.add(id)
  }
  // These operations only append events; a repository may skip loading old history.
  const changes = repository.issueChanges ?? repository
  for (const target of targets) {
    const issue = changes.getIssue(target.id)
    check(issue && hasAccess(user, issue.project), '缺陷不存在或无权访问', 404)
    if (kind === 'edit' || kind === 'archivePlan') {
      check(issue.rev === target.rev, '有其他成员更新了此缺陷，请查看最新内容后再提交', 409)
      if (kind === 'archivePlan') archivePlan(issue, input, context)
      else if (!editIssue(issue, input.fields, context)) continue
    } else if (kind === 'comment') {
      const { text } = input
      check(valid(text, 2000))
      issue.history.push({ user: user.id, time, text: text.trim() })
    } else {
      const { watch } = input
      check(typeof watch === 'boolean')
      if (issue.followers.includes(user.id) === watch) continue
      if (watch) issue.followers.push(user.id)
      else issue.followers = issue.followers.filter((id) => id !== user.id)
    }
    if (kind !== 'watch') issue.updated = time
    changes.saveIssue(issue)
  }
}
