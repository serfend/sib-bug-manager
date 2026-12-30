// @ts-check
/** @import { Member } from '../../shared/workspace-types.js' */
import { canChange, canCollaborate, isAdmin } from '../../shared/permissions.mjs'
export { hasAccess } from '../../shared/permissions.mjs'

/** @param {unknown} ok @param {string} [clientCode] @returns {asserts ok} */
export function check(ok, message = '提交的内容不正确', status = 400, clientCode = undefined) {
  if (!ok) throw Object.assign(new Error(message), { status, clientCode })
}

/** @param {unknown} value @param {number} max @returns {value is string} */
export const valid = (value, max) => typeof value === 'string' && !!value.trim() && value.length <= max

/** @param {Member} member @param {unknown} kind */
export function checkChange(member, kind) {
  if (kind === 'member' && isAdmin(member)) check(false, '请使用邀请链接添加成员', 403)
  const management = kind === 'project' || kind === 'rename' || kind === 'member' || kind === 'tag'
  check(canChange(member, kind), management ? '仅项目管理员可操作' : '当前角色无权执行此操作', 403)
}

/** @param {Member} member */
export function checkAttachmentWrite(member) {
  check(canCollaborate(member), '当前角色仅可查看和下载附件', 403)
}
