// @ts-check
/** @import { DefectSource, Issue, IssueFields, Member } from '../../shared/workspace-types.js' */
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
import { sourceKey, sourceTypes, validSourceFields } from '../../shared/defect-sources.mjs'
import { canIssue, canWriteIssues } from '../../shared/permissions.mjs'
import { check } from './workspace-rules.mjs'

/**
 * @param {WorkspaceWriter} repository
 * @param {Extract<Mutation, {kind: 'defectSource'}>} input
 * @param {Member} actor
 * @param {number} time
 */
export function updateSource(repository, input, actor, time) {
  const projects = repository.getProjects()
  const project = projects.find(p => p.id === input.project)
  check(project && canWriteIssues(actor, project.id), '无权维护该项目的缺陷来源', 403)
  const items = project.defectSources ??= []
  const { fields } = input
  check(validSourceFields(fields), '请检查来源标题、日期、负责人和内容长度')
  const { title, reference, subject, date, detail, status, owner } = fields
  const values = { title: title.trim(), reference: reference.trim(), subject: subject.trim(), date,
    detail: detail.trim(), status, owner, updated: time }
  const current = input.action === 'edit' ? items.find(row => row.id === input.id) : undefined
  if (input.action === 'edit') {
    check(current, '来源不存在', 404)
    check(canIssue(actor, 'edit', { ...current, project: project.id }), '无权编辑该来源', 403)
    check(current.rev === input.rev, '来源已更新，请核对最新内容后再提交', 409)
  } else {
    check(input.action === 'create' && (input.type === 'design' || input.type === 'complaint'), '来源类型无效')
    check(canIssue(actor, 'create', { project: project.id, reporter: actor.id }), '无权登记来源', 403)
  }
  if (owner !== current?.owner) {
    check(repository.getMembers().some(m => m.id === owner && canWriteIssues(m, project.id)), '请选择项目协作成员')
  }
  const type = input.action === 'create' ? input.type : current?.type
  check(type)
  check(!values.reference || !items.some(row => row !== current && row.type === type &&
    row.reference.toLowerCase() === values.reference.toLowerCase()), sourceTypes[type].reference + '已存在', 409)
  if (current && current.status !== status) {
    (current.transitions ??= []).push({ time, from: current.status, to: status })
  }
  /** @type {DefectSource} */
  const row = current ? Object.assign(current, values, { rev: current.rev + 1 }) :
    { ...values, type, id: (items.at(-1)?.id ?? 0) + 1, rev: 1, created: time, reporter: actor.id }
  if (!current) items.push(row)
  repository.saveProjects(projects)
  return row.id
}

/** @param {WorkspaceWriter} repository @param {Issue} issue @param {IssueFields['sourceLink']} link */
export function applySourceLink(repository, issue, link) {
  check(link && link.project === issue.project && (link.action === 'link' || link.action === 'unlink'), '来源关联无效')
  const source = repository.getProjects().find(p => p.id === issue.project)?.defectSources?.find(row => row.id === link.id)
  check(source, '当前项目中找不到该来源', 404)
  const ids = issue.sourceIds ?? []
  const added = link.action === 'link'
  check(added !== ids.includes(source.id), added ? '已关联该来源' : '关联已解除', 409)
  const next = added ? [...ids, source.id] : ids.filter(id => id !== source.id)
  if (next.length) issue.sourceIds = next
  else delete issue.sourceIds
  return (added ? '关联' : '解除关联') + sourceTypes[source.type].name + ' ' + sourceKey(source)
}
