// @ts-check
/** @import { Draft, Member, Project, TransferMatch, TransferPreset } from './workspace-types.js' */
import { defectOptionsFor } from './defect-fields.mjs'
import { ownerFields, validOwnerIds } from './issue-owners.mjs'
import { canWriteIssues } from './permissions.mjs'
import { modules, prioritiesFor } from './workspace.mjs'

export const maxTransfers = 50
/** @param {unknown} text @param {number} max */
const validText = (text, max) => typeof text === 'string' && text === text.trim() && !!text &&
  text.length <= max && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text)
/** @param {unknown} text */
export const validTransferDepartment = text => validText(text, 40)

/** @param {TransferMatch} match */
function conditionKey({ module, priority, category, keyword }) {
  return JSON.stringify([module, priority, category, keyword?.toLowerCase()])
}

/** @param {TransferPreset[]} items @param {Project} project */
export function transferError(items, project) {
  if (!Array.isArray(items) || items.length > maxTransfers) return '最多保存 50 条转接预设'
  const ids = new Set()
  const names = new Set()
  const conditions = new Set()
  for (const item of items) {
    if (!Number.isSafeInteger(item?.id) || item.id < 1 || ids.has(item.id) || typeof item.enabled !== 'boolean' ||
        Object.keys(item).some(k => !['id', 'name', 'recipients', 'department', 'enabled', 'match'].includes(k)))
      return '预设格式无效'
    ids.add(item.id)
    if (!validText(item.name, 32)) return '请输入 1 至 32 个字符的预设名称'
    const name = item.name.toLowerCase()
    if (names.has(name)) return '预设名称已存在'
    names.add(name)
    if (item.department !== undefined && !validTransferDepartment(item.department)) return '请输入 1 至 40 个字符的部门名称'
    if (!validOwnerIds(item.recipients) || !item.recipients.length || item.recipients.length > 20)
      return '请选择 1 至 20 名接收人'
    const m = item.match
    if (m === undefined) continue
    if (!m || typeof m !== 'object' || Array.isArray(m) ||
        Object.keys(m).some(k => !['module', 'priority', 'category', 'keyword'].includes(k)) ||
        (m.module !== undefined && (!Number.isInteger(m.module) || !modules[m.module])) ||
        (m.priority !== undefined && (!Number.isInteger(m.priority) || !prioritiesFor(project.defectProfile)[m.priority])) ||
        (m.category !== undefined && !defectOptionsFor(project.defectProfile).category?.includes(m.category)) ||
        (m.keyword !== undefined && !validText(m.keyword, 64))) return '自动指定条件无效'
    if (!item.enabled) continue
    const key = conditionKey(m)
    if (conditions.has(key)) return '已有相同条件的自动预设，请调整条件或停用原预设'
    conditions.add(key)
  }
  return ''
}

/** @param {Member[]} members @param {number} project */
export function transferContacts(members, project) {
  return new Map(members.filter(m => canWriteIssues(m, project)).map(m => [m.id, m]))
}

/** @param {TransferPreset} item @param {Map<number, Member>} contacts */
export const availableTransfer = (item, contacts) => item.recipients.every(id => contacts.has(id))

/** @param {TransferPreset[]} items @param {Map<number, Member>} contacts
 * @param {Pick<Draft, 'module'|'priority'|'category'|'title'>} draft */
export function matchTransfer(items, contacts, draft) {
  let fallback
  for (const item of items) {
    const m = item.match
    if (!m || !item.enabled || !availableTransfer(item, contacts)) continue
    if (!Object.keys(m).length) fallback = item
    else if ((m.module === undefined || m.module === draft.module) &&
      (m.priority === undefined || m.priority === draft.priority) &&
      (!m.category || m.category === draft.category) &&
      (!m.keyword || draft.title.toLowerCase().includes(m.keyword.toLowerCase()))) return item
  }
  return fallback
}

/** @param {number[]} ids @param {Project} project @param {string} [department] */
export function assignmentFields(ids, project, department) {
  return { ...ownerFields(ids), ...(project.defectProfile === 'gsx'
    ? department && { department } : department !== undefined && { transferDepartment: department }) }
}
