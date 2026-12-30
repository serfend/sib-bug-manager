// @ts-check
/** @import { Activity, DefectKey, Issue, IssueFields, Member } from '../../shared/workspace-types.js' */
/** @import { IssueMutation, MutationContext, WorkspaceWriter } from './repository.js' */
import {
  statesFor, prioritiesFor, modules, environmentsFor, issueKey, moveBlocker, moveMessages, flowNoteLimit,
} from '../../shared/workspace.mjs'
import { tagsFor } from '../../shared/issue-tags.mjs'
import { versionsFor } from '../../shared/project-versions.mjs'
import { canSelectModel, productModelError, productModelText } from '../../shared/product-model.mjs'
import { canAssignOwners, canIssue, canWriteIssues, issueActions, issueFieldAction } from '../../shared/permissions.mjs'
import { ownerIds, sameOwners, validOwnerIds } from '../../shared/issue-owners.mjs'
import { validTransferDepartment } from '../../shared/transfer-presets.mjs'
import { mentions } from '../../shared/mentions.mjs'
import {
  isTraceKey, productionChoice, productionError, productionSummary, sameProduction, traceError, traceLabels,
} from '../../shared/product-trace.mjs'
import { check, hasAccess, valid } from './workspace-rules.mjs'
import { archivePlan } from './archive-plan.mjs'
import { applySampleChange, sampleChangeAction } from './sample-change.mjs'
import { dateError, defectLabels, gsxError, gsxFields } from '../../shared/defect-fields.mjs'
import { validDefectText } from './defect-profile.mjs'
import { applyTestLinks } from './test-links.mjs'
import { applySourceLink } from './defect-sources.mjs'
import { changeDuplicate } from './duplicate-merge.mjs'
import { updateSuspension } from './suspension.mjs'

export const maxIssueTargets = 100
/** @satisfies {Record<keyof IssueFields, string>} */
const labels = {
  ...defectLabels,
  ...gsxFields,
  ...traceLabels,
  production: '生产制样',
  testLink: '关联测试',
  testLinks: '关联测试',
  sourceLink: '缺陷来源',
  title: '标题',
  description: '描述',
  sampleChange: '样品变更与验证',
  owner: '负责人',
  owners: '负责人',
  transferDepartment: '转接部门',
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
/** @param {string} key @returns {key is DefectKey} */
const defectField = (key) => Object.hasOwn(defectLabels, key)

/** @param {Issue} issue @param {number[]} ids */
function setOwners(issue, ids) {
  issue.owner = ids[0] ?? 0
  if (ids.length > 1) issue.owners = ids
  else delete issue.owners
}

/** @param {number[]} ids */
function assignmentEvent(ids) {
  if (!ids.length) return {}
  return { assignedTo: ids[0], ...(ids.length > 1 && { assignedIds: ids }) }
}

/** @param {number[]} ids @param {Member[]} members @param {number} project */
function ownerNames(ids, members, project) {
  const people = new Map(members.map((member) => [member.id, member]))
  return ids.map((id) => {
    const member = people.get(id)
    check(member && canWriteIssues(member, project), '负责人需要该项目的协作权限')
    return member.name.replaceAll('，', ',')
  }).join('、') || '未分配'
}

/**
 * @param {Issue} issue
 * @param {IssueFields} fields
 * @param {Member[]} members
 * @param {Member} actor
 * @param {WorkspaceWriter} repository
 * @param {boolean} [creating]
 */
function applyFields(issue, fields, members, actor, repository, creating = false) {
  // A combined patch must not grant itself access by assigning the actor first.
  const original = { ...issue }
  const changes = []
  let linkAction = ''
  const previousState = issue.state
  const legacy = !issue.workflow || issue.workflow === 'legacy'
  const gsx = issue.defectProfile === 'gsx'
  const options = {
    state: statesFor(issue.workflow), priority: prioritiesFor(issue.defectProfile),
    environment: environmentsFor(issue.defectProfile), module: modules,
  }
  for (const [field, value] of Object.entries(fields)) {
    check(editable(field) && (gsx || !Object.hasOwn(gsxFields, field)))
    if (field !== 'state' && field !== 'owner' && field !== 'owners') {
      const action = issueFieldAction(field)
      const initial = creating && (action === 'edit' || (field === 'priority' && value === original.priority) ||
        (field === 'tags' && Array.isArray(value) && !value.length))
      check(initial || canIssue(actor, action, original), '当前无权' + issueActions[action][0], 403)
    }
    if (field === 'transferDepartment') {
      check(!gsx && (value === '' || validTransferDepartment(value)), '转接部门无效')
      continue // Applied with the final owner list, regardless of patch key order.
    }
    if (field === 'owner' || field === 'owners') {
      // New clients may send both representations. Validate and apply them as one change.
      if (field === 'owner' && Object.hasOwn(fields, 'owners')) continue
      const ids = field === 'owners' ? value : value === 0 ? [] : [value]
      check(validOwnerIds(ids) && (fields.owner === undefined || fields.owner === (ids[0] ?? 0)), '负责人列表无效')
      const changed = !sameOwners(ownerIds(issue), ids)
      check(!changed || canAssignOwners(actor, original), moveMessages.assignment, 403)
      check(!gsx || ids.length, '请选择负责人')
      const names = ownerNames(ids, members, issue.project)
      if (changed) {
        setOwners(issue, ids)
        changes.push('将负责人修改为 ' + names)
      }
      continue
    }
    if (field === 'sourceLink') {
      const action = applySourceLink(repository, issue, fields.sourceLink)
      changes.push(action)
      linkAction = [linkAction, action].filter(Boolean).join('，')
      continue
    }
    if (field === 'testLink' || field === 'testLinks') {
      const plans = repository.getProjects().find((p) => p.id === issue.project)?.testPlans
      const action = applyTestLinks(issue, fields, plans ?? [])
      if (action) changes.push(action)
      linkAction = [linkAction, action].filter(Boolean).join('，')
      continue
    }
    if (isTraceKey(field)) {
      const error = traceError(field, value)
      check(!error && typeof value === 'string', error)
      const text = value.trim()
      if (text === (issue[field] ?? '')) continue
      if (text) issue[field] = text
      else delete issue[field]
      // Avoid exposing device identifiers in the activity feed and notifications.
      changes.push((text ? '修改了' : '清空了') + labels[field])
      continue
    }
    if (field === 'production') {
      const error = productionError(fields.production)
      check(!error && fields.production, error)
      if (sameProduction(fields.production, issue.production)) continue
      const next = productionChoice(fields.production.type, fields.production.parts)
      if (next.type) issue.production = next
      else delete issue.production
      changes.push(next.type ? '生产制样：' + productionSummary(next) : '清空了生产制样')
      continue
    }
    if (defectField(field) || field === 'department' || field === 'affiliation') {
      check(validDefectText(field, value, issue.defectProfile), labels[field] + '无效')
      const text = value.trim()
      if (text === (issue[field] ?? '')) continue
      if (text) issue[field] = text
      else delete issue[field]
      changes.push((text ? '修改了' : '清空了') + labels[field])
      continue
    }
    if (field === 'productModel') {
      const error = productModelError(value)
      check(!error, error)
      const model = productModelText(value)
      if (model === productModelText(issue.productModel)) continue
      if (model) {
        const project = repository.getProjects().find((p) => p.id === issue.project)
        check(project && canSelectModel(project, model), '请选择当前项目目录中的产品型号')
        issue.productModel = model
      } else delete issue.productModel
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
      check(field === 'title' ? valid(value, gsx ? 255 : 120) : typeof value === 'string' && value.length <= 5000,
        labels[field] + '无效或超长')
    } else if (field === 'tester') {
      const member = members.find((m) => m.id === value && canWriteIssues(m, issue.project))
      check(member, labels[field] + '需要该项目的协作权限')
      display = member.name.replaceAll('，', ',')
    } else if (field === 'version') {
      const project = repository.getProjects().find((p) => p.id === issue.project)
      check(project && typeof value === 'number' && Number.isInteger(value), '版本无效')
      const version = versionsFor(project.versionCatalog).items[value]
      check(version && (!version.archived || value === issue.version), '版本无效或已归档，请重新选择')
      display = version.name.replaceAll('，', ',')
    } else if (field === 'tags') {
      const ids = fields.tags
      const tags = tagsFor(repository.getProjects().find((p) => p.id === issue.project)?.tagCatalog)
      check(
        Array.isArray(ids) &&
          ids.length <= tags.length &&
          ids.every((id) => Number.isInteger(id) && tags[id] && (!tags[id].archived || issue.tags.includes(id))),
        '标签无效或已归档，请重新选择',
      )
      display = [...new Set(ids)].map((id) => tags[id].name).join('、') || '无'
    } else {
      const choices = options[field]
      check(typeof value === 'number' && Number.isInteger(value) && choices[value])
      display = field === 'priority' ? 'P' + value + (gsx ? '（' + choices[value] + '）' : '') : choices[value]
    }
    if (JSON.stringify(issue[field]) === JSON.stringify(value)) continue
    if (field === 'state') {
      const blocker = moveBlocker(original, value, actor)
      if (blocker) check(false, issueKey(issue.id) + '：' + moveMessages[blocker], blocker === 'plan' ? 400 : 403)
      if (legacy && issue.state === 2 && value === 1) display += '（验证未通过）'
      if (legacy && issue.state === 3) display += '（重新打开）'
    }
    Object.assign(issue, { [field]: value })
    changes.push('将' + labels[field] + '修改' + (display ? '为 ' + display : ''))
  }
  const error = dateError(issue)
  check(!error, error)
  const started = previousState !== 1 && issue.state === 1
  // All v1 workflows reserve 3 for completion, but can leave it through different edges.
  const reopened = previousState === 3 && issue.state !== 3
  const recheck = legacy ? reopened || started : previousState !== issue.state && issue.state !== 3
  if (recheck && issue.owner) {
    const eligible = new Set(members.filter((m) => canWriteIssues(m, issue.project)).map((m) => m.id))
    const current = ownerIds(issue)
    const retained = current.filter((id) => eligible.has(id))
    if (retained.length !== current.length) {
      check(canAssignOwners(actor, original), moveMessages.assignment, 403)
      setOwners(issue, retained)
      if (!started || retained.length)
        changes.push('将负责人修改为 ' + ownerNames(retained, members, issue.project) + '（原负责人已无项目协作权限）')
    }
  }
  if (issue.state === 1 && !issue.owner) {
    check(started, '处理中的缺陷需要负责人')
    check(canAssignOwners(actor, original), moveMessages.assignment, 403)
    issue.owner = actor.id
    changes.push('领取了缺陷')
  }
  if (!gsx) {
    const reassigned = !sameOwners(ownerIds(original), ownerIds(issue))
    const previous = original.transferDepartment ?? ''
    const department = fields.transferDepartment ?? (reassigned ? '' : previous)
    if (department !== previous) {
      if (department) {
        check(issue.owner, '转接部门需要接收人')
        if (!reassigned) ownerNames(ownerIds(issue), members, issue.project)
        issue.transferDepartment = department
      } else delete issue.transferDepartment
      changes.push(department ? '转接到 ' + department.replaceAll('，', ',') : '清空了转接部门')
    }
  }
  if (gsx) {
    const missing = gsxError(issue)
    check(!missing, missing)
  }
  return { action: changes.join('，'), linkAction }
}

/**
 * @param {WorkspaceWriter} repository
 * @param {Extract<IssueMutation, { kind: 'create' }>} input
 * @param {MutationContext} context
 */
function createIssue(repository, { project, fields }, { user, members, time, events }) {
  check(typeof project === 'number')
  check(canIssue(user, 'create', { project, reporter: user.id }), '无权在该项目创建缺陷', 403)
  const target = repository.getProjects().find((p) => p.id === project)
  check(target && fields && (target.defectProfile === 'gsx' || fields.title) && !fields.state)
  /** @type {Issue} */
  const issue = {
    id: repository.nextIssueId(),
    project,
    ...(target.workflow && target.workflow !== 'legacy' && { workflow: target.workflow }),
    ...(target.defectProfile && { defectProfile: target.defectProfile }),
    title: '',
    reporter: user.id,
    owner: 0,
    state: 0,
    priority: 2,
    description: '',
    module: 0,
    version: versionsFor(target.versionCatalog).defaultId,
    environment: 1,
    tags: [],
    followers: [user.id],
    created: time,
    updated: time,
    rev: 1,
    history: [{ user: user.id, time, action: '创建了缺陷' }],
  }
  const { linkAction } = applyFields(issue, fields, members, user, repository, true)
  if (issue.transferDepartment) issue.history[0].action += '，转接到 ' + issue.transferDepartment.replaceAll('，', ',')
  if (linkAction) issue.history[0].action += '，' + linkAction
  if (issue.sampleChange) issue.history[0].action += '，' + sampleChangeAction(undefined, issue.sampleChange)
  const owners = ownerIds(issue)
  Object.assign(issue.history[0], assignmentEvent(owners))
  const department = issue.transferDepartment || issue.department
  if (department) issue.history[0].flowDepartment = department
  repository.saveIssue(issue)
  events?.push({
    id: issue.id, project, rev: issue.rev, created: true, assignment: issue.owner ? 'assign' : undefined,
    ...assignmentEvent(owners.filter((id) => id !== user.id)),
    ...(issue.workflow && { workflow: issue.workflow }),
  })
  return issue.id
}

/**
 * @param {Issue} issue
 * @param {Extract<IssueMutation, {kind: 'edit'}>} input
 * @param {MutationContext} context
 * @param {WorkspaceWriter} repository
 */
function editIssue(issue, { fields, flowNote, targets, reminderDays }, { user, members, time, events }, repository) {
  check(fields && typeof fields === 'object')
  if (reminderDays !== undefined) check(canIssue(user, 'suspend', issue), '无权设置挂起提醒', 403)
  if (flowNote !== undefined) {
    check(targets.length === 1 && valid(flowNote, flowNoteLimit), '流转说明无效或超长')
    check(canIssue(user, 'comment', issue), '当前无权填写流转说明', 403)
  }
  const { state } = issue
  const previous = ownerIds(issue)
  const previousDepartment = issue.transferDepartment || issue.department || ''
  const edit = applyFields(issue, fields, members, user, repository)
  const reminder = updateSuspension(issue, state, reminderDays, time)
  const action = [edit.action, reminder].filter(Boolean).join('，')
  const owners = ownerIds(issue)
  const department = issue.transferDepartment || issue.department || ''
  const reassigned = !sameOwners(previous, owners)
  check(flowNote === undefined || issue.state !== state || reassigned || previousDepartment !== department,
    '请先变更状态、负责人或部门')
  if (!action) return false

  issue.rev++
  const before = new Set(previous)
  const added = owners.filter((id) => !before.has(id))
  /** @type {Activity} */
  const entry = { user: user.id, time, action, ...assignmentEvent(added) }
  if (reassigned && previous.length) entry.flowOwners = owners
  if (previousDepartment !== department) entry.flowDepartment = department
  if (flowNote !== undefined) entry.flowNote = flowNote.trim()
  if (issue.state !== state) {
    entry.fromState = state
    entry.toState = issue.state
  }
  issue.history.push(entry)
  const assignment = added.length ? 'assign' : owners.length < previous.length ? 'unassign' : undefined
  if (events && (assignment || issue.state !== state)) {
    events.push({
      id: issue.id, project: issue.project, rev: issue.rev,
      ...(issue.workflow && { workflow: issue.workflow }),
      assignment,
      ...assignmentEvent(added.filter((id) => id !== user.id)),
      ...(issue.state !== state && {
        statusRecipients: [...owners, issue.reporter, ...issue.followers].filter((id) => id && id !== user.id),
      }),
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
  if (kind === 'duplicate') {
    changeDuplicate(repository.issueChanges ?? repository, input, context)
    return
  }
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
  /** @type {Member[] | undefined} */
  let mentionedMembers
  for (const target of targets) {
    const issue = changes.getIssue(target.id)
    check(issue && hasAccess(user, issue.project), '缺陷不存在或无权访问', 404)
    check(kind === 'watch' || canWriteIssues(user, issue.project), '该项目的缺陷仅可查看', 403)
    if (kind === 'comment' || kind === 'archivePlan')
      check(canIssue(user, kind, issue), '当前无权' + issueActions[kind][0], 403)
    if (kind === 'edit' || kind === 'archivePlan') {
      check(issue.rev === target.rev, '有其他成员更新了此缺陷，请查看最新内容后再提交', 409)
      if (kind === 'archivePlan') archivePlan(issue, input, context, repository)
      else if (!editIssue(issue, input, context, repository)) continue
    } else if (kind === 'comment') {
      const { text } = input
      check(valid(text, 2000))
      issue.history.push({ user: user.id, time, text: text.trim() })
      if (context.events && text.includes('@')) {
        mentionedMembers ??= context.members.filter((m) => m.id !== user.id && mentions(text, m.name))
        const mentioned = mentionedMembers.filter((m) => hasAccess(m, issue.project)).map((m) => m.id)
        if (mentioned.length) context.events.push({ id: issue.id, project: issue.project, rev: issue.rev, mentioned })
      }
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
