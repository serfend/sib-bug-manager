// @ts-check
// This module also runs unchanged inside the downloadable, standalone HTML tool.
/** @typedef {'time' | 'current' | 'voltage'} Field */
/** @typedef {Partial<Record<Field, string>>} Units */
/** @typedef {Record<string, unknown>} RecordData */
/** @typedef {{ sample: number, time?: number, current?: number, voltage?: number, gap?: boolean }} Sample */
/** @typedef {(text: string, delimiter: string) => (RecordData | null)[]} TableReader */

export const dataLimit = 5 * 1024 * 1024
const rowLimit = 100000
const tooMany = '记录超过 10 万条，请拆分后处理'
export const defaultUnits = { time: 's', current: 'mA', voltage: 'V' }
export const exampleLog = [
  't=0ms  current=25mA voltage=3.31V',
  't=10ms current=0.042A voltage=3290mV',
  't=20ms current=38mA voltage=3.30V',
].join('\n')

/** @param {File} file */
export async function readDataFile(file) {
  if (file.size > dataLimit) throw Error('文件超过 5 MB，请拆分后处理')
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw Error('文件编码无法识别，请转换为 UTF-8 文本')
  }
}

/** @type {Record<Field, Record<string, number>>} */
const scales = {
  time: { s: 0, ms: -3, us: -6, 秒: 0, 毫秒: -3, 微秒: -6 },
  current: { a: 3, ma: 0, ua: -3, 安: 3, 毫安: 0, 微安: -3 },
  voltage: { v: 0, mv: -3, uv: -6, 伏: 0, 毫伏: -3, 微伏: -6 },
}
/** @param {string} key @returns {[Field, string] | undefined} */
function field(key) {
  const name = key.replace(/[\s_./()[\]（）-]/g, '')
  const time = /^(?:timestamp|elapsed|time|ts|t|采样时间|时间戳|时间)([muµμ]?s|[毫微]?秒)?$/i.exec(name)
  if (time) return ['time', time[1] || '']
  const current = /^(?:current|amps?|i|电流)([muµμ]?a|[毫微]?安)?$/i.exec(name)
  if (current) return ['current', current[1] || '']
  const voltage = /^(?:voltage|volts?|u|v|电压)([muµμ]?v|[毫微]?伏)?$/i.exec(name)
  if (voltage) return ['voltage', voltage[1] || '']
}

/** @param {Field} kind @param {unknown} raw @param {string} unit */
function measurement(kind, raw, unit) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return
  const text = String(raw).trim()
  const number = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:e([+-]?\d+))?\s*([a-zµμ毫微安伏秒]*)$/i.exec(text)
  if (!number) return
  const actual = number[3] || unit
  if (actual.startsWith('M')) return
  const power = scales[kind][actual.toLowerCase().replace(/[µμ]/g, 'u')]
  if (typeof power !== 'number') return
  // Shift the decimal exponent once, without multiplying floating point approximations.
  const value = Number(number[1] + 'e' + (Number(number[2] || 0) + power))
  if (Number.isFinite(value)) return value
}

/** @param {unknown} value */
function clockSeconds(value) {
  if (typeof value !== 'string') return
  const clock = /^(?:(\d{4}-\d{2}-\d{2})[ T])?([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(\.\d+)?(Z|[+-]\d\d:\d\d)?$/.exec(value)
  if (!clock) return
  const [, date, hour, minute, second, fraction, zone] = clock
  const start = date ? Date.parse(date + 'T00:00:00' + (zone || 'Z')) / 1000 : 0
  if (Number.isFinite(start)) return start + Number(hour) * 3600 + Number(minute) * 60 + Number(second + (fraction || ''))
}

/** @param {string} line @returns {RecordData} */
function logRecord(line) {
  /** @type {RecordData} */
  const record = {}
  const prefix = /^\[?((?:\d{4}-\d\d-\d\d[ T])?\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)(?=\]|\s|$)/.exec(line)
  let hasTime = false
  const pair = /(?:^|[\s,;|[，；])([a-z_µμ\u4e00-\u9fff]{1,40}(?:[([][^()[\]]{1,6}[)\]])?)\s*[:=：]\s*([^\s,;|\]，；]+)(?:\s+([muµμ]?[avs]|[毫微]?[安伏秒])(?=$|[\s,;|\]，；])(?!\s*[:=：]))?/gi
  for (const [, key, raw, unit] of line.matchAll(pair)) {
    const column = field(key)
    if (!column) continue
    if (Object.hasOwn(record, key)) throw Error('同一行含有重复测量字段，请先选择单个通道')
    if (column[0] === 'time') hasTime = true
    record[key] = raw + (unit || '')
  }
  if (prefix && !hasTime) record.time = prefix[1]
  return record
}

/** @param {unknown} value @returns {value is RecordData} */
function object(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value @returns {unknown[]} */
function jsonRecords(value) {
  // Unwrap a single collection, never guess between multiple data streams.
  const root = value
  for (let depth = 0; depth < 4 && object(value); depth++) {
    if (Object.keys(value).some((key) => {
      const column = field(key)
      return column && column[0] !== 'time'
    })) break
    const children = Object.values(value).filter((entry) => object(entry) || Array.isArray(entry))
    const lists = children.filter(Array.isArray)
    if (lists.length === 1) return lists[0]
    if (children.length !== 1) break
    value = children[0]
  }
  return Array.isArray(value) ? value : [root]
}

/** @param {string} text @param {TableReader} [readTable] */
function records(text, readTable) {
  if (/^\s*[{[]/.test(text)) {
    try {
      return { format: 'JSON', entries: jsonRecords(JSON.parse(text)) }
    } catch {
      // A stream can contain multiple JSON objects, malformed lines or bracketed log prefixes.
    }
  }
  const lines = text.split(/\r\n?|\n/, rowLimit + 3)
  if (!lines.at(-1)) lines.pop()
  if (lines.length > rowLimit + 1) throw Error(tooMany)
  const first = lines.find((line) => line.trim() && !line.trimStart().startsWith('#')) || ''
  if (readTable && !/[:=：]/.test(first)) {
    const delimiter = ['\t', ',', ';'].find((separator) => first.includes(separator))
    if (first.split(delimiter || ',', 65).some((name) => field(name.replaceAll('"', '')))) {
      if (lines.some((line) => line.length > 16384)) throw Error('表格单行过长，请检查分隔符')
      return { format: delimiter === '\t' ? 'TSV' : 'CSV', entries: readTable(text, delimiter || ',') }
    }
  }
  let json = false
  const entries = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('{')) {
      json = true
      try {
        entries.push(JSON.parse(line))
      } catch {
        entries.push(null)
      }
    } else entries.push(logRecord(line))
  }
  return { format: json ? 'JSONL' : 'LOG', entries }
}

/**
 * @param {string} source
 * @param {Units} [units]
 * @param {TableReader} [readTable]
 */
export default function cleanData(source, units = {}, readTable) {
  if (source.length > dataLimit || new TextEncoder().encode(source).length > dataLimit)
    throw Error('数据超过 5 MB，请拆分后处理')
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(source)) throw Error('仅支持 UTF-8 文本文件')
  const text = source.replace(/^\uFEFF/, '')
  if (!text.trim()) throw Error('没有可处理的数据')
  const { format, entries } = records(text, readTable)
  if (entries.length > rowLimit) throw Error(tooMany)
  /** @type {Sample[]} */
  const rows = []
  let invalid = 0
  let clocks = 0
  let current = 0
  let voltage = 0
  let gap = false
  for (const [index, entry] of entries.entries()) {
    if (!object(entry)) {
      gap = true
      continue
    }
    /** @type {Sample} */
    const row = { sample: index + 1 }
    let clock = false
    let reading = false
    /** @param {RecordData} record @param {number} depth */
    function collect(record, depth) {
      for (const [name, value] of Object.entries(record)) {
        const key = field(name)
        if (!key) {
          if (depth < 3 && object(value)) collect(value, depth + 1)
          continue
        }
        const [kind, unit] = key
        if (kind !== 'time') reading = true
        if (value == null || value === '') continue
        const measured = measurement(kind, value, unit || units[kind] || defaultUnits[kind])
        const time = kind === 'time' ? clockSeconds(value) : undefined
        const numeric = measured ?? time
        if (numeric == null) invalid++
        else {
          if (row[kind] != null && row[kind] !== numeric)
            throw Error('第 ' + row.sample + ' 条记录含有冲突的测量字段，请先选择单个通道')
          row[kind] = numeric
          if (kind === 'time') clock = time != null
        }
      }
    }
    collect(entry, 0)
    if (row.current == null && row.voltage == null) {
      // Unrelated diagnostics are not failed samples.
      gap ||= reading
      continue
    }
    if (gap && rows.length) row.gap = true
    gap = false
    if (row.current != null) current++
    if (row.voltage != null) voltage++
    if (clock) clocks++
    rows.push(row)
  }
  if (!rows.length) throw Error('未找到有效的电流或电压。请核对 current、voltage、I、V 或中文字段及单位')
  const timed = rows.every((row) => row.time != null) && (!clocks || clocks === rows.length)
  const origin = clocks && timed ? rows[0].time : undefined
  if (origin != null) {
    for (const row of rows) row.time = Number(((row.time ?? 0) - origin).toFixed(6))
  }
  return { rows, format, timed, current, voltage, invalid, skipped: entries.length - rows.length }
}

/** @param {ReturnType<typeof cleanData>} result @param {'current' | 'voltage'} [kind] */
export function dataCsv(result, kind) {
  const current = result.current && kind !== 'voltage'
  const voltage = result.voltage && kind !== 'current'
  const lines = [(result.timed ? 'time_s' : 'sample') + (current ? ',current_mA' : '') + (voltage ? ',voltage_V' : '')]
  for (const row of result.rows) {
    // Only chart files need the empty pair that separates two runs of good samples.
    if (kind && row.gap) lines.push(',')
    const cells = [result.timed ? row.time : row.sample]
    if (current) cells.push(row.current)
    if (voltage) cells.push(row.voltage)
    lines.push(cells.join(','))
  }
  return lines.join('\r\n') + '\r\n'
}
