// @ts-check
/** @import { Member } from '../../shared/workspace-types.js' */
import { canChange, canIssue, canWriteIssues, canWriteTests, isAdmin } from '../../shared/permissions.mjs'
export { hasAccess } from '../../shared/permissions.mjs'

/** @param {Member} user @param {number | undefined} founder */
export const isFoundingAdmin = (user, founder) => isAdmin(user) && user.id === founder

/** @param {unknown} ok @param {string} [clientCode] @returns {asserts ok} */
export function check(ok, message = '提交的内容不正确', status = 400, clientCode = undefined) {
  if (!ok) throw Object.assign(new Error(message), { status, clientCode })
}

/** @param {unknown} value @param {number} max @returns {value is string} */
export const valid = (value, max) => typeof value === 'string' && !!value.trim() && value.length <= max

/** @param {Member} member @param {unknown} kind */
export function checkChange(member, kind) {
  if (kind === 'member' && isAdmin(member)) check(false, '请使用邀请链接添加成员', 403)
  const management = kind === 'project' || kind === 'rename' || kind === 'member' || kind === 'tag' ||
    kind === 'version' || kind === 'fault' || kind === 'knowledge'
  check(canChange(member, kind), management ? '仅项目管理员可操作' : '当前角色无权执行此操作', 403)
}

/** @param {Member} member @param {number} project @param {'issues' | 'tests'} [area] */
export function checkAttachmentWrite(member, project, area = 'issues') {
  check(area === 'tests' ? canWriteTests(member, project) : canWriteIssues(member, project), '当前角色仅可查看和下载附件', 403)
}

/** @param {Member} member @param {Parameters<typeof canIssue>[2]} issue */
export function checkIssueUpload(member, issue) {
  check(canIssue(member, 'upload', issue), '当前无权上传缺陷附件', 403)
}
