// @ts-check
/** @import { DefectSource, SourceFields } from './workspace-types.js' */
export const sourceTypes = {
  design: { name: '设计变更', prefix: 'DC', subject: '变更范围', reference: '变更单号', date: '变更日期', detail: '变更说明' },
  complaint: { name: '客诉', prefix: 'CS', subject: '客户名称', reference: '客诉单号', date: '反馈日期', detail: '客诉内容' },
}
export const sourceStatuses = /** @type {const} */ (['待处理', '跟进中', '已完成'])
export const sourceLimits = { title: 120, reference: 60, subject: 100, detail: 3000 }

/** @param {Pick<DefectSource, 'type' | 'id'>} item */
export const sourceKey = item => sourceTypes[item.type].prefix + '-' + String(item.id).padStart(3, '0')

/** @param {SourceFields} fields */
export function validSourceFields(fields) {
  if (!fields || typeof fields !== 'object') return false
  const { title, date, owner, status } = fields
  for (const key of /** @type {(keyof typeof sourceLimits)[]} */ (Object.keys(sourceLimits))) {
    if (typeof fields[key] !== 'string' || fields[key].length > sourceLimits[key]) return false
  }
  return !!title.trim() && Number.isSafeInteger(owner) && owner > 0 && sourceStatuses.includes(status) &&
    typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
}
