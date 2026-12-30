// @ts-check
import { validDate } from './defect-fields.mjs'

export const repeatLabels = { none: '不重复', daily: '每天', weekdays: '每个工作日', weekly: '每周', monthly: '每月' }
export const scheduleLimits = { title: 100, location: 160, notes: 2000 }
export const minDate = '1901-01-01'
export const maxDate = '2100-12-31'

/**
 * @typedef {{
 *   title: string; location: string; notes: string
 *   startDate: string; endDate: string; startTime: string; endTime: string
 *   repeat: keyof typeof repeatLabels; until: string
 * }} Schedule
 * @typedef {Schedule & { id: string; rev: number }} SavedSchedule
 */

/** @param {string} day */
const inRange = day => typeof day === 'string' && validDate(day) && day >= minDate && day <= maxDate
/** @param {string} time */
const clock = time => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)

// Dates are inclusive local calendar days. Two empty times denote an all-day event.
/** @param {Schedule} event */
export function scheduleError({ title, location, notes, startDate, endDate, startTime, endTime, repeat, until }) {
  if (typeof title !== 'string' || !title.trim() || title.length > scheduleLimits.title) return '请填写日程标题，最多 100 字'
  if (typeof location !== 'string' || location.length > scheduleLimits.location ||
    typeof notes !== 'string' || notes.length > scheduleLimits.notes) return '地点或备注过长'
  if (!inRange(startDate) || !inRange(endDate)) return '请选择有效的开始和结束日期'
  if (endDate < startDate) return '结束日期不能早于开始日期'
  if (startTime !== '' || endTime !== '') {
    if (!clock(startTime) || !clock(endTime)) return '请填写有效的开始和结束时间'
    if (startDate === endDate && endTime <= startTime) return '结束时间必须晚于开始时间'
  }
  if (typeof repeat !== 'string' || !Object.hasOwn(repeatLabels, repeat)) return '请选择重复方式'
  if (repeat === 'none') return until === '' ? '' : '非重复日程不能设置重复截止日'
  if (startDate !== endDate) return '跨天日程不支持重复'
  if (!inRange(until) || until < startDate) return '重复截止日不能早于开始日期'
  return ''
}
