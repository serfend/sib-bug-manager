// @ts-check
/** @import { Issue } from '../../shared/workspace-types.js' */
/** @import { IssueMutation, IssueWriter, MutationContext } from './repository.js' */
import { canManageDuplicate } from '../../shared/permissions.mjs'
import { issueKey } from '../../shared/workspace.mjs'
import { check, hasAccess } from './workspace-rules.mjs'

/**
 * Both rows are locked before validation. The reverse index on the primary makes
 * rejecting chains possible without scanning (or locking) the whole project.
 * @param {IssueWriter} changes
 * @param {Extract<IssueMutation, {kind: 'duplicate'}>} input
 * @param {MutationContext} context
 */
export function changeDuplicate(changes, input, { user, time }) {
  const { project, action, targets } = input
  check(action === 'merge' || action === 'undo', '归并操作无效')
  check(project && Number.isSafeInteger(project) && project > 0, '请指定归并项目')
  check(Object.keys(input).every((key) => ['actor', 'project', 'kind', 'action', 'targets'].includes(key)))
  check(Array.isArray(targets) && targets.length === 2 && targets.every((t) =>
    t && Number.isSafeInteger(t.id) && t.id > 0 && Number.isSafeInteger(t.rev) && t.rev > 0 &&
    Object.keys(t).every((key) => key === 'id' || key === 'rev')), '请指定来源、主缺陷和双方版本')
  check(targets[0].id !== targets[1].id, '不能归并到自身')
  const source = changes.getIssue(targets[0].id)
  const primary = changes.getIssue(targets[1].id)
  check(source && primary && source.project === project && primary.project === project && hasAccess(user, project),
    '缺陷不存在于当前项目或无权访问', 404)
  check(canManageDuplicate(user, source, primary), '归并与撤销需要双方缺陷的归并权限', 403)
  check(source.rev === targets[0].rev && primary.rev === targets[1].rev, '缺陷已更新，请重新比对双方内容', 409)
  check(!source.duplicateSources?.length && !primary.duplicateOf, '不支持链式归并，请先撤销已有关系', 409)

  const sources = primary.duplicateSources ?? []
  const undo = action === 'undo'
  if (undo) {
    check(source.duplicateOf === primary.id && sources.includes(source.id), '归并关系已变化，请重新查看', 409)
    delete source.duplicateOf
    primary.duplicateSources = sources.filter((id) => id !== source.id)
    if (!primary.duplicateSources.length) delete primary.duplicateSources
  } else {
    check(!source.duplicateOf && !sources.includes(source.id), '来源已归并，请先撤销原关系', 409)
    source.duplicateOf = primary.id
    primary.duplicateSources = [...sources, source.id]
  }

  /** @param {Issue} issue @param {string} action */
  function record(issue, action) {
    issue.rev++
    issue.updated = time
    issue.history.push({ user: user.id, time, action })
    changes.saveIssue(issue)
  }
  record(source, (undo ? '撤销归并，原主缺陷 ' : '标记为重复，归并至 ') + issueKey(primary.id))
  record(primary, (undo ? '撤销归并，移除来源 ' : '归并了重复缺陷 ') + issueKey(source.id))
}
