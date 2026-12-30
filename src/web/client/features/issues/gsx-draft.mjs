// @ts-check
/** @import { Draft, Member } from '../../../../shared/workspace-types.js' */
import {
  defectLabels, defectLimit, defectOptionsFor, gsxError, gsxFields, validDate,
} from '../../../../shared/defect-fields.mjs'
import { canCollaborate } from '../../../../shared/permissions.mjs'
import { ownerIds, sameOwners } from '../../../../shared/issue-owners.mjs'

/** @param {Draft} draft @param {Member[]} members @param {Draft} [base] */
export function gsxDraftError(draft, members, base) {
  const missing = gsxError(draft)
  if (missing) return missing
  if (draft.title.length > 255) return '缺陷标题不能超过 255 字'
  // Former members can stay on historical issues, but cannot be chosen for a new assignment.
  const eligible = new Set(members.filter(canCollaborate).map((m) => m.id))
  if (base?.tester !== draft.tester && !eligible.has(draft.tester ?? 0))
    return gsxFields.tester + '需要当前项目的协作权限'
  const ids = ownerIds(draft)
  if ((!base || !sameOwners(ownerIds(base), ids)) && ids.some((id) => !eligible.has(id)))
    return '负责人需要当前项目的协作权限'
  const options = defectOptionsFor('gsx')
  for (const key of /** @type {const} */ (['severity', 'frequency', 'category'])) {
    if (!options[key]?.includes(draft[key] ?? '')) return '请重新选择' + defectLabels[key]
  }
  for (const key of /** @type {const} */ (['department', 'affiliation'])) {
    const value = draft[key] ?? ''
    if (value.length > defectLimit(key) || /[\r\n\u0085\u2028\u2029]/u.test(value))
      return gsxFields[key] + '须为 64 字以内的单行文本'
  }
  for (const key of /** @type {const} */ (['startDate', 'dueDate'])) {
    const value = draft[key]
    if (value && !validDate(value)) return defectLabels[key] + '无效'
  }
  return ''
}
