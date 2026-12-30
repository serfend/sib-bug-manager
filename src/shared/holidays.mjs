// @ts-check
/**
 * @typedef {{ name: string; rest: string[]; work: string[] }} HolidayGroup
 * @typedef {{ url: string; published: string; groups: HolidayGroup[]; syncedAt?: number }} HolidayYear
 * @typedef {{ name: string; work: boolean; custom?: boolean }} SpecialDay
 * @typedef {Record<string, SpecialDay>} HolidayMap
 * @typedef {{
 *   rev: number; automatic: boolean; nextSync: number; years: Record<number, HolidayYear>
 *   checks: Record<number, { at: number; error?: string; missing?: boolean }>
 *   overrides: HolidayMap
 * }} HolidaySettings
 */

export const firstNoticeYear = 2021
/** @param {number} [now] */
export const chinaYear = (now = Date.now()) => new Date(now + 8 * 3600000).getUTCFullYear()

// A notice can include dates in December of the preceding calendar year.
/** @param {Record<number, HolidayYear>} years @param {HolidayMap} [overrides] @returns {HolidayMap} */
export function holidayMap(years, overrides = {}) {
  /** @type {HolidayMap} */
  const result = {}
  for (const { groups } of Object.values(years)) {
    for (const { name, rest, work } of groups) {
      for (const date of rest) result[date] = { name, work: false }
      for (const date of work) result[date] = { name, work: true }
    }
  }
  for (const [date, item] of Object.entries(overrides)) result[date] = { ...item, custom: true }
  return result
}

/** @param {string} date @param {HolidayMap} days */
export function workingDay(date, days) {
  return days[date]?.work ?? ![0, 6].includes(new Date(date).getUTCDay())
}

/** @param {SpecialDay} item */
export function holidayTitle(item) {
  return item.name + ' · ' + (item.work ? item.custom ? '上班' : '调休上班' : item.custom ? '休息' : '放假')
}
