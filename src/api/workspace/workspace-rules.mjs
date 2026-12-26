// @ts-check
import { roles } from '../../shared/workspace.mjs'

/** @param {unknown} ok @param {string} [clientCode] @returns {asserts ok} */
export function check(ok, message = '提交的内容不正确', status = 400, clientCode = undefined) {
  if (!ok) throw Object.assign(new Error(message), { status, clientCode })
}

/** @param {unknown} value @param {number} max @returns {value is string} */
export const valid = (value, max) => typeof value === 'string' && !!value.trim() && value.length <= max

/** @param {import('../../shared/workspace-types.js').Member} member @param {number} project */
export const hasAccess = (member, project) =>
  member.role === roles[0] || member.projects?.includes(project) === true
