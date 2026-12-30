// @ts-check
/** @typedef {ReturnType<typeof import('./measurement-data.mjs').parseMeasurement>} MeasurementTable */
/** @typedef {'current' | 'voltage'} MeasurementKind */

export const measurementUnits = {
  current: ['A', 'mA', 'μA', 'nA', 'kA', 'MA'],
  voltage: ['V', 'mV', 'μV', 'nV', 'kV', 'MV'],
}
export const chartTitles = { current: '电流输出图', voltage: '电压图' }

/** @type {Record<string, number>} */
const powers = { M: 6, k: 3, m: -3, μ: -6, n: -9 }

// Untagged values already use the data unit selected by the user.
/** @param {string} source @param {string} target */
export const unitPower = (source, target) => source ? (powers[source[0]] ?? 0) - (powers[target[0]] ?? 0) : 0

/** @param {MeasurementTable} table @param {MeasurementKind} kind */
export function measurementAxes({ columns }, kind) {
  const x = columns.findIndex((col) => col.kind === 'time' && col.count >= 2)
  const choices = columns.flatMap((col, i) => col.count >= 2 && (!col.kind || col.kind === kind) ? [i] : [])
  let y = choices.find((i) => columns[i].kind === kind)
  if (y === undefined && !columns[0].name && choices.length > 1)
    y = kind === 'voltage' && choices.length === 3 ? choices[2] : choices[1]
  y ??= choices[0] ?? -1
  const horizontal = x < 0 && y > 0 && !columns[0].name && columns[0].count >= 2 ? 0 : x
  return { x: horizontal, y, choices }
}

/** @param {MeasurementTable} table @param {number} x @param {number} y @param {string} unit */
export function measurementSeries({ columns, rows }, x, y, unit) {
  const vertical = columns[y]
  const horizontal = columns[x]
  const scale = 10 ** unitPower(vertical.unit, unit)
  let xMin = Infinity, xMax = -Infinity, min = Infinity, max = -Infinity
  let count = 0, average = 0, segment = 0
  /** @type {{ x: number, y: number, segment: number }[]} */
  const points = []
  // Retain extrema in input order per display bucket. Stats and gaps always use the full dataset.
  const stride = Math.ceil(rows / 1000)
  for (let start = 0; start < rows; start += stride) {
    const bucket = []
    let low = 0, high = 0
    for (let i = start; i < Math.min(start + stride, rows); i++) {
      const xx = horizontal ? horizontal.values[i] : i + 1
      const yy = vertical.values[i] * scale
      if (!Number.isFinite(xx) || !Number.isFinite(yy)) {
        segment++
        continue
      }
      min = Math.min(min, yy)
      max = Math.max(max, yy)
      xMin = Math.min(xMin, xx)
      xMax = Math.max(xMax, xx)
      average += (yy - average) / ++count
      bucket.push({ x: xx, y: yy, segment })
      if (yy < bucket[low].y) low = bucket.length - 1
      if (yy > bucket[high].y) high = bucket.length - 1
    }
    for (let i = 0; i < bucket.length; i++)
      if (!i || i === low || i === high || i === bucket.length - 1) points.push(bucket[i])
  }
  if (count < 2) return { error: '所选列的有效数据对不足两行，请调整选列' }
  if (xMin === xMax) return { error: '横轴数值相同，请改选采样序号或其他列' }
  if (!Number.isFinite(xMax - xMin) || !Number.isFinite(max - min))
    return { error: '数值范围过大，请检查数据或更换单位' }
  return {
    points, min, max, xMin, xMax, average, count, skipped: rows - count, unit,
    xLabel: horizontal ? horizontal.name || '第 ' + (x + 1) + ' 列' : '采样序号',
    yLabel: vertical.name || '第 ' + (y + 1) + ' 列',
  }
}

/** @param {string} source @param {MeasurementKind} kind */
export function measurementFilename(source, kind) {
  const stem = source.replace(/\.[^.]*$/, '').normalize('NFC')
    .replace(/[<>:"/\\|?*\p{Cc}\p{Cf}\u2028\u2029]/gu, '_').trim()
  return chartTitles[kind] + (stem ? '-' + Array.from(stem).slice(0, 48).join('') : '') + '.png'
}
