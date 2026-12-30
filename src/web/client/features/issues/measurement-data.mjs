// @ts-check
import Papa from 'papaparse'
import { measurementFormatNames, measurementFormats } from './measurement-formats.mjs'
import { measurementUnits, unitPower } from './measurement-series.mjs'

const rowsLimit = 200000
const columnsLimit = 64
const cellsLimit = 2000000

/** @param {File} file */
export async function readMeasurement(file) {
  const name = file.name.toLowerCase()
  if (!measurementFormats.some(({ extension }) => name.endsWith('.' + extension)))
    throw Error('请选择 ' + measurementFormatNames + ' 格式的数据文件')
  if (!file.size) throw Error('数据文件为空')
  if (file.size > 10 * 1024 * 1024) throw Error('数据文件不能超过 10 MB，请分段导入')
  const bytes = new Uint8Array(await file.arrayBuffer().catch(() => { throw Error('文件读取失败，请重新选择') }))
  const bom = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8'
  let text
  try {
    text = new TextDecoder(bom, { fatal: true }).decode(bytes)
  } catch {
    try {
      text = new TextDecoder('gb18030', { fatal: true }).decode(bytes)
    } catch {
      throw Error('无法识别文件编码，请另存为 UTF-8 后重试')
    }
  }
  return parseMeasurement(text)
}

/** @param {string} text */
function separator(text) {
  const sample = text.slice(0, 16384)
  const options = ['\t', ';', ',', '|']
  const probe = Papa.parse(sample, {
    comments: '#', skipEmptyLines: true, preview: 20, delimitersToGuess: options,
  })
  if (!probe.errors.some((error) => error.type === 'Delimiter')) return probe.meta.delimiter
  // Sparse rows can defeat delimiter detection. A run of spaces is one separator in instrument logs.
  return options.find((item) => sample.includes(item)) ?? ' '
}

const numeric = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:e([+-]?\d+))?\s*([kmμµun]?[av]|[mμµun]?s|[毫微纳]?[安伏秒])?$/i
const unitToken = /(?:^|[^a-z])([kmμµun]?[av]|[mμµun]?s|[毫微纳]?[安伏秒])(?=$|[^a-z\u4e00-\u9fff])/gi
const units = [...measurementUnits.current, ...measurementUnits.voltage, 's', 'ms', 'μs', 'ns']

/** @param {string} token */
function asUnit(token) {
  const symbol = token.replace('毫', 'm').replace('微', 'μ').replace('纳', 'n')
    .replace('伏', 'V').replace('秒', 's').replace('安', 'A')
  const prefix = symbol.startsWith('M') ? 'M' : symbol.slice(0, -1).toLowerCase().replace(/[uµ]/, 'μ')
  const unit = prefix + symbol.slice(-1).toUpperCase().replace('S', 's')
  return units.includes(unit) ? unit : ''
}

/** @param {string} text */
function unitOf(text) {
  const token = Array.from(text.matchAll(unitToken)).at(-1)?.[1]
  return token ? asUnit(token) : ''
}

/** @param {string[]} fields */
function spaceFields(fields) {
  /** @type {string[]} */
  const result = []
  for (const field of fields) {
    if (!field) continue
    const previous = result.at(-1)
    if (previous && ((/^[[(（]/.test(field) && unitOf(field)) ||
      (field.length <= 2 && asUnit(field) && numeric.test(previous))))
      result[result.length - 1] += field
    else result.push(field)
  }
  return result
}

/** @param {string} name @param {string} unit */
function kindOf(name, unit) {
  if (unit) return unit.endsWith('A') ? 'current' : unit.endsWith('V') ? 'voltage' : 'time'
  if (/时间|时刻|序号|采样点|time|index|elapsed|^(t|ts|x|sample)$/i.test(name)) return 'time'
  if (/电流|current|ampere|^i(?:out|in|\d*)$/i.test(name)) return 'current'
  if (/电压|volt|^[uv](?:out|in|\d*)$/i.test(name)) return 'voltage'
  return ''
}

/** @param {string} name */
function column(name) {
  const unit = unitOf(name)
  return { name, unit, kind: kindOf(name, unit), count: 0, values: /** @type {number[]} */ ([]),
    origin: /** @type {number | undefined} */ (undefined) }
}

/** @param {string} cell */
function clockSeconds(cell) {
  const time = /^(?:(\d{4}-\d\d-\d\d)[T ])?([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(\.\d+)?(Z|[+-]\d\d:\d\d)?$/.exec(cell)
  if (!time) return NaN
  const [, date, hour, minute, second, fraction, zone] = time
  const day = date ? Date.parse(date + 'T00:00:00' + (zone || 'Z')) / 1000 : 0
  return day + Number(hour) * 3600 + Number(minute) * 60 + Number(second + (fraction || ''))
}

/** @param {ReturnType<typeof column>} col @param {string} cell */
function valueOf(col, cell) {
  if (col.origin !== undefined) return clockSeconds(cell) - col.origin
  if (!col.count && (!col.kind || col.kind === 'time') && cell.includes(':')) {
    const seconds = clockSeconds(cell)
    if (!Number.isFinite(seconds)) return NaN
    col.origin = seconds
    col.kind = 'time'
    col.unit = 's'
    col.name = '相对时间 (s)'
    return 0
  }
  const match = numeric.exec(cell)
  if (!match) return NaN
  if (!match[3]) return Number(cell)
  const unit = asUnit(match[3])
  if (!unit || (col.kind && kindOf('', unit) !== col.kind)) return NaN
  if (!col.unit) {
    col.unit = unit
    col.kind = kindOf('', unit)
  }
  // Convert once in decimal so equivalent readings like 3.3 V and 3300 mV yield one flat trace.
  return Number(match[1] + 'e' + (Number(match[2] ?? 0) + unitPower(unit, col.unit)))
}

/** @param {string} input */
export function parseMeasurement(input) {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input)) throw Error('请选择纯文本数据，不能导入二进制文件')
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  // Bound pathological lines before the CSV parser allocates a field for every delimiter.
  let lines = 0
  for (let start = 0; start < text.length;) {
    const end = text.indexOf('\n', start)
    const next = end < 0 ? text.length : end
    if (next - start > 16384) throw Error('单行数据过长，请检查文件格式')
    if (++lines > rowsLimit + 2) throw Error('数据超过 20 万行，请分段导入')
    start = next + 1
  }
  const sep = /^sep=([,;\t|])\n/i.exec(text)
  const delimiter = sep?.[1] ?? separator(text)
  /** @type {ReturnType<typeof column>[]} */
  let columns = []
  let rows = 0
  let hasUnitsRow = false
  Papa.parse(text.slice(sep?.[0].length ?? 0), {
    comments: '#', delimiter, newline: '\n', skipEmptyLines: true,
    step(/** @type {import('papaparse').ParseStepResult<string[]>} */ { data, errors }) {
      if (errors.length) throw Error('数据引号不匹配，请检查文件格式')
      let fields = data.map((cell) => cell.trim())
      if (delimiter === ' ') fields = spaceFields(fields)
      if (!fields.length || (fields.length === 1 && !fields[0])) return
      if (fields.length > columnsLimit) throw Error('数据超过 64 列，请减少列数')
      if (delimiter === ';') fields = fields.map((cell) => cell.replace(',', '.'))
      if (!columns.length) {
        const header = !fields.some((cell) => numeric.test(cell))
        columns = fields.map((name) => column(header ? name.slice(0, 80) : ''))
        if (header) return
      } else if (!rows && !hasUnitsRow && fields.length === columns.length && fields.some(Boolean) &&
        fields.every((field) => !field || asUnit(field))) {
        hasUnitsRow = true
        columns = columns.map((col, i) => column(fields[i] ? col.name + ' (' + fields[i] + ')' : col.name))
        return
      }
      if (++rows > rowsLimit) throw Error('数据超过 20 万行，请分段导入')
      if (rows * columns.length > cellsLimit) throw Error('数据超过 200 万个单元格，请分段导入')
      // Keep row positions, even for broken records, so a gap never becomes a zero or a shifted sample.
      for (const [i, col] of columns.entries()) {
        const value = fields.length !== columns.length ? NaN : valueOf(col, fields[i])
        if (Number.isFinite(value)) col.count++
        col.values.push(value)
      }
    },
  })
  if (!columns.some((col) => col.count >= 2)) throw Error('没有足够的数据，请提供至少两行有效数值')
  return { rows, columns: columns.map((col) => ({ ...col, values: Float64Array.from(col.values) })) }
}
