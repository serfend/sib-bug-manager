// @ts-check
import Papa from 'papaparse'
import cleanData from './data-cleaner.mjs'

/** @param {string} text @param {string} delimiter */
function readTable(text, delimiter) {
  /** @type {string[]} */
  let names = []
  /** @type {(Record<string, string> | null)[]} */
  const records = []
  Papa.parse(text, {
    delimiter, comments: '#', skipEmptyLines: 'greedy',
    /** @param {import('papaparse').ParseStepResult<string[]>} result */
    step({ data, errors }) {
      if (errors.length) throw Error('表格引号不匹配，请检查数据')
      if (data.length > 64) throw Error('表格超过 64 列，请减少列数')
      const fields = data.map((cell) => cell.trim())
      if (!names.length) {
        names = fields
        if (new Set(names).size !== names.length) throw Error('表头列名重复，请检查数据')
      } else if (fields.length !== names.length) {
        records.push(null)
      } else {
        records.push(Object.fromEntries(names.map((name, i) => [name, fields[i]])))
      }
    },
  })
  return records
}

/** @param {string} source @param {Parameters<typeof cleanData>[1]} [units] */
export function convertData(source, units) {
  return cleanData(source, units, readTable)
}
