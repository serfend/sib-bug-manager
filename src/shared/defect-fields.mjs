// @ts-check
/** @import { CaseRun, DefectKey, DefectFields, IssueFields, TestCase, TestLink, TestPlan } from './workspace-types.js' */
import { prioritiesFor } from './workspace.mjs'
export const defectLabels = {
  severity: '严重程度', frequency: '复现概率', category: '缺陷类别',
  foundVersion: '复现版本号', fixedVersion: '修复版本号',
  startDate: '开始时间', dueDate: '截止时间',
  steps: '重现步骤', cause: '原因分析', solution: '解决方案',
}
export const defectKeys = /** @type {DefectKey[]} */ (Object.keys(defectLabels))
/** @type {Partial<Record<DefectKey, string[]>>} */
export const defectOptions = {
  severity: ['致命', '严重', '一般', '轻微'],
  frequency: ['必现', '经常', '偶现', '难以复现'],
  category: ['功能', '界面', '性能', '兼容性', '数据', '其他'],
}
export const gsxFields = Object.freeze({ tester: '测试人员', department: '处理部门', affiliation: '归属项目' })
/** @type {typeof defectOptions} */
const gsxOptions = {
  severity: ['致命', '严重', '一般', '建议'],
  frequency: ['必现', '大概率复现', '小概率复现', '仅出现一次'],
  category: ['功能问题', '接口问题', 'UI问题', '蓝牙问题', '兼容性问题', '易用性问题', '需求问题',
    '需求变更问题', '算法问题', '性能问题', '安全问题', '硬件问题'],
}
Object.values(gsxOptions).forEach((options) => Object.freeze(options))
Object.freeze(gsxOptions)
/** @param {'gsx'} [profile] */
export const defectOptionsFor = (profile) => profile === 'gsx' ? gsxOptions : defectOptions

// Validate required values on the merged record; option membership and project access
// are checked separately when a new value is submitted.
/** @param {IssueFields} fields */
export function gsxError(fields) {
  const { title, description, tester, owner, priority } = fields
  if (typeof title !== 'string' || !title.trim()) return '请填写缺陷标题'
  if (typeof description !== 'string' || !description.trim()) return '请填写缺陷描述'
  if (tester == null || !Number.isSafeInteger(tester) || tester <= 0) return '请选择测试人员'
  if (owner == null || !Number.isSafeInteger(owner) || owner <= 0) return '请选择负责人'
  if (priority == null || !Number.isInteger(priority) || !prioritiesFor('gsx')[priority]) return '请选择优先级'
  for (const key of /** @type {const} */ (['severity', 'frequency', 'category', 'foundVersion'])) {
    const value = fields[key]
    if (typeof value !== 'string' || !value.trim()) return (key === 'foundVersion' ? '请填写' : '请选择') + defectLabels[key]
  }
  return ''
}
export const isDateField = (/** @type {string} */ key) => key === 'startDate' || key === 'dueDate'
export const isLongField = (/** @type {string} */ key) => ['steps', 'cause', 'solution'].includes(key)
export const defectLimit = (/** @type {string} */ key) => isLongField(key) ? 2000 : 64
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

/** @param {DefectFields} issue @returns {TestLink[]} */
export function testLinksOf(issue) {
  return issue.testLinks ?? (issue.testLink ? [issue.testLink] : [])
}

/** @param {TestLink} link */
export function testLinkKey(link) {
  return [link.planId, link.caseId, link.run].join(':')
}

/** @param {TestLink | null} [a] @param {TestLink | null} [b] */
export function sameTestLink(a, b) {
  return a?.planId === b?.planId && a?.caseId === b?.caseId && a?.run === b?.run
}

/** @param {string} value */
export function validDate(value) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
}

/** @param {DefectFields} fields */
export function dateError({ startDate, dueDate }) {
  return startDate && dueDate && startDate > dueDate ? '截止时间不能早于开始时间' : ''
}

/** @param {TestPlan[]} plans @param {TestLink | null} [link] */
export function linkedTest(plans, link) {
  const plan = link && plans.find((p) => p.id === link.planId)
  const item = plan?.cases.find((c) => c.id === link?.caseId)
  return { plan, item }
}
