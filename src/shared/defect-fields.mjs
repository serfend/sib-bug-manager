// @ts-check
/** @import { CaseRun, TestCase } from './workspace-types.js' */
export const caseResults = ['未测', '通过', '跳过', '受阻', '失败']
export const caseTypes = [
  '功能测试', '性能测试', '配置相关', '安装部署', '接口测试', '安全相关', '兼容性测试', 'UI测试', '其他',
]

/** @param {TestCase} item @returns {CaseRun[]} */
export function caseHistory(item) {
  if (item.history?.length) return item.history
  // Before run tracking, only the last outcome was stored. Never infer missing attempts.
  const { result, executor, executed } = item
  return result && executor != null && executed != null ? [{ result, executor, executed, legacy: true }] : []
}

/** @param {string} value */
export function validDate(value) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
}
