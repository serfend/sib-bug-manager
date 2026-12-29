// @ts-check
/** @typedef {keyof typeof columnLabels} Column */
/** @typedef {{ field: Column; op: string; value: string }} Condition */
/** @typedef {{ join: 'AND' | 'OR'; rows: Condition[] }} Query */
import { columnLabels, columnsFor } from './view-columns.mjs'
import { isDateField, validDate } from './defect-fields.mjs'

export const operators = { '=': '等于', '!=': '不等于', '~': '包含', '!~': '不包含',
  '>=': '不早于', '<=': '不晚于', '>': '晚于', '<': '早于' }
export const dateColumn = (/** @type {string} */ key) => isDateField(key) || key === 'created' || key === 'updated'
const fieldNames = new Map(columnsFor('gsx').sortKeys.map((k) => [columnLabels[k], k]))
fieldNames.set('标题', 'title')
export const ruleLimit = 20

/** @param {Query} query */
export function formatQuery({ rows, join }) {
  return rows.map(({ field, op, value }) => columnLabels[field] + ' ' + op + ' ' + JSON.stringify(value))
    .join(' ' + join + ' ')
}

// Only a flat AND or OR group; the visual and text editors must round-trip without losing conditions.
/** @param {string} source @param {'gsx'} [profile] @returns {Query} */
export function parseQuery(source, profile) {
  if (source.length > 6000) throw Error('查询过长')
  const { sortKeys } = columnsFor(profile)
  /** @type {Condition[]} */
  const rows = []
  let rest = source.trim()
  /** @type {'AND' | 'OR' | undefined} */
  let join
  while (rest) {
    if (rows.length >= ruleLimit) throw Error('最多 20 个条件')
    const match = /^([\p{L}]+)\s*(!=|!~|>=|<=|=|~|<|>)\s*("(?:[^"\\]|\\.)*"|[^\s"]+)/u.exec(rest)
    if (!match) throw Error('第 ' + (rows.length + 1) + ' 个条件格式不正确')
    const [, key, op, raw] = match
    const field = fieldNames.get(key) ?? sortKeys.find((k) => k === key)
    if (!field || !sortKeys.includes(field)) throw Error('未知字段：' + key)
    let value
    try { value = raw.startsWith('"') ? JSON.parse(raw) : raw } catch { throw Error('引号或转义符不正确') }
    if (value.length > 256 || /[\r\n]/.test(value)) throw Error('条件值须为 256 字以内的单行文本')
    if (dateColumn(field)) {
      if (op.includes('~') || (!value && !['=', '!='].includes(op)) || (value && !validDate(value)))
        throw Error('日期条件无效，请使用 YYYY-MM-DD')
    } else if (/[<>]/.test(op)) throw Error('仅日期字段可比较先后')
    if (op.includes('~') && !value.trim()) throw Error('包含条件不可为空')
    rows.push({ field, op, value })
    rest = rest.slice(match[0].length).trimStart()
    if (!rest) break
    const token = /^(AND|OR)\s+/i.exec(rest)
    const connector = token?.[1].toUpperCase()
    if (!token || (connector !== 'AND' && connector !== 'OR') || (join && join !== connector))
      throw Error('同一组条件请统一使用 AND 或 OR')
    join = connector
    rest = rest.slice(token[0].length)
  }
  return { rows, join: join ?? 'AND' }
}
