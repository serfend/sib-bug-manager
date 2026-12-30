// @ts-check
/** @import { Production, ProductTrace, SamplePart, TraceKey } from './workspace-types.js' */

export const traceLabels = { batchNumber: '产品批次号', bluetoothNumber: '蓝牙号', serialNumber: '序列号' }
export const traceKeys = /** @type {TraceKey[]} */ (Object.keys(traceLabels))
export const traceLimit = 128
export const productionTypes = /** @type {const} */ (['生产量产', '生产样机', '研发制样', 'NPI制样'])
export const sampleParts = /** @type {const} */ (['电极', '点胶', '包装', '全流程'])

/** @param {string} key @returns {key is TraceKey} */
export const isTraceKey = (key) => Object.hasOwn(traceLabels, key)

// These are identifiers from labels or devices, not numbers or necessarily MAC addresses.
/** @param {TraceKey} key @param {unknown} value */
export function traceError(key, value) {
  if (typeof value !== 'string') return traceLabels[key] + '必须是文本'
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return traceLabels[key] + '不能包含换行或无效字符'
  if (value.trim().length > traceLimit) return traceLabels[key] + '最多 ' + traceLimit + ' 个字符'
  return ''
}

/** @param {Production['type']} type */
export const hasSampleParts = (type) => type === '研发制样' || type === 'NPI制样'

/** @param {Production | undefined} value */
export function productionError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some((key) => key !== 'type' && key !== 'parts')) return '生产制样信息格式不正确'
  const { type, parts } = value
  if (type !== undefined && !productionTypes.includes(type)) return '生产类型无效'
  if (parts === undefined) return ''
  if (!hasSampleParts(type)) return '仅研发制样和NPI制样可填写制样部分'
  if (!Array.isArray(parts) || parts.length > sampleParts.length ||
      parts.some((part) => !sampleParts.includes(part)) || new Set(parts).size !== parts.length) return '制样部分无效或重复'
  return parts.includes('全流程') && parts.length > 1 ? '全流程不能与其他制样部分同时选择' : ''
}

/** @param {Production['type']} type @param {SamplePart[]} [parts] @returns {Production} */
export function productionChoice(type, parts = []) {
  if (!type) return {}
  const ordered = hasSampleParts(type) ? sampleParts.filter((part) => parts.includes(part)) : []
  return ordered.length ? { type, parts: ordered } : { type }
}

/** @param {Production} value @param {SamplePart} part */
export function toggleSamplePart({ type, parts = [] }, part) {
  const others = parts.filter((item) => item !== part && item !== '全流程')
  if (parts.includes(part)) return productionChoice(type, others)
  return productionChoice(type, part === '全流程' ? [part] : [...others, part])
}

/** @param {Production | undefined} a @param {Production | undefined} b */
export function sameProduction(a, b) {
  if (a === b) return true
  return a?.type === b?.type &&
    sampleParts.every((part) => !!a?.parts?.includes(part) === !!b?.parts?.includes(part))
}

/** @param {Production | undefined} value */
export function productionSummary(value) {
  return [value?.type, value?.parts?.join('、')].filter(Boolean).join(' · ')
}

/** @param {ProductTrace} issue */
export function traceValues(issue) {
  return [...traceKeys.map((key) => issue[key] ?? ''), issue.production?.type ?? '', issue.production?.parts?.join('、') ?? '']
}

// CSV quotes alone don't prevent spreadsheets from rounding or dropping leading zeros.
/** @param {ProductTrace} issue */
export function traceCsvValues(issue) {
  return traceValues(issue).map((text) =>
    /^(?:0\d+|\d{16,}|\d+(?:[.:/-]\d+)+|\d+(?:\.\d+)?[eE][+-]?\d+)$/.test(text) ? "'" + text : text)
}
