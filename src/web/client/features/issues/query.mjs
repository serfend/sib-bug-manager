// @ts-check
/** @typedef {keyof typeof columnLabels} Column */
/** @typedef {{ field: Column; op: string; value: string }} Condition */
/** @typedef {{ join: 'AND' | 'OR'; rows: Condition[] }} Query */
import { columnLabels } from '../../../../shared/view-columns.mjs'
export { operators, dateColumn, ruleLimit, formatQuery, parseQuery } from '../../../../shared/view-query.mjs'

/** @param {Query} query @param {(field: Column) => string | string[]} get */
export function matchesQuery({ rows, join }, get) {
  /** @param {Condition} row */
  const matches = ({ field, op, value }) => {
    const raw = get(field)
    const v = value.toLowerCase()
    if (Array.isArray(raw)) {
      const found = (raw.length ? raw : ['']).some((item) => op.includes('~')
        ? item.toLowerCase().includes(v) : item.toLowerCase() === v)
      return op.startsWith('!') ? !found : found
    }
    const text = raw.toLowerCase()
    if (op === '~') return text.includes(v)
    if (op === '!~') return !text.includes(v)
    if (op === '=' || op === '!=') {
      const same = text === v || (field === 'priority' && text.split(' ')[0] === v) ||
        (field === 'id' && text === 'sib-' + v.replace(/^#/, '')) ||
        ((field === 'tags' || field === 'followers') && text.split('、').includes(v))
      return op === '=' ? same : !same
    }
    if (!text) return false
    if (op === '>=') return text >= v
    if (op === '<=') return text <= v
    return op === '>' ? text > v : text < v
  }
  return join === 'AND' ? rows.every(matches) : rows.some(matches)
}
