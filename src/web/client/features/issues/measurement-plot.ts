import { chartTitles, type measurementSeries, type MeasurementKind } from './measurement-series.mjs'

type Series = Extract<ReturnType<typeof measurementSeries>, { points: unknown }>

export function formatReading(value: number) {
  const short = Number(value.toPrecision(5))
  return Math.abs(short) >= 1e6 || (short !== 0 && Math.abs(short) < 0.001)
    ? short.toExponential() : String(short)
}

export function paintMeasurement(canvas: HTMLCanvasElement, kind: MeasurementKind, series: Series) {
  const { min, max, xMin, xMax, unit, points } = series
  const width = Math.max(290, Math.min(520, canvas.clientWidth))
  const height = 222
  const ratio = 1440 / width
  canvas.width = 1440
  canvas.height = Math.round(height * ratio)
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw Error('图表绘制失败，请重试')
  ctx.scale(ratio, ratio)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  const accent = kind === 'current' ? '#087165' : '#2d61ed'
  const face = '"Inter Variable", "Noto Sans SC Variable", "Microsoft YaHei", sans-serif'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = accent
  ctx.font = '600 13px ' + face
  const heading = chartTitles[kind] + ' (' + unit + ')'
  ctx.fillText(heading, 12, 17)
  const headingWidth = ctx.measureText(heading).width
  ctx.font = '12px ' + face
  ctx.fillStyle = '#53637b'

  const fit = (text: string, space: number) => {
    if (ctx.measureText(text).width <= space) return text
    const characters = Array.from(text)
    while (characters.length && ctx.measureText(characters.join('') + '…').width > space) characters.pop()
    return characters.join('') + '…'
  }
  ctx.textAlign = 'right'
  ctx.fillText(fit('源列：' + series.yLabel, width - headingWidth - 32), width - 12, 17)

  // Offsets keep small changes visible when a clock or DC baseline has many leading digits.
  const xBase = formatReading(xMin) === formatReading(xMax) ? xMin : 0
  const yBase = min !== max && formatReading(min) === formatReading(max) ? min : 0
  const top = yBase ? 57 : 43
  const bottom = 168
  const ticks = min === max ? [min] : Array.from({ length: 5 }, (_, i) => min + (max - min) * (i / 4))
  const labels = ticks.map((value) => formatReading(value - yBase))
  const left = 17 + Math.max(...labels.map((label) => ctx.measureText(label).width))
  const right = width - 14
  const px = (value: number) => left + (value - xMin) / (xMax - xMin) * (right - left)
  const py = (value: number) => min === max ? (top + bottom) / 2 : bottom - (value - min) / (max - min) * (bottom - top)
  ctx.lineWidth = 0.8
  ctx.strokeStyle = '#dce2eb'
  ctx.beginPath()
  if (yBase) ctx.fillText('纵轴基准 ' + yBase + ' ' + unit, right, 36)
  ticks.forEach((value, i) => {
    const y = py(value)
    ctx.fillText(labels[i], left - 8, y)
    ctx.moveTo(left, y)
    ctx.lineTo(right, y)
  })
  const divisions = Math.max(1, Math.floor((right - left) / 94))
  for (let i = 0; i <= divisions; i++) {
    const value = xMin + (xMax - xMin) * (i / divisions)
    const x = px(value)
    ctx.textAlign = i === 0 ? 'left' : i === divisions ? 'right' : 'center'
    ctx.fillText(formatReading(value - xBase), x, bottom + 16)
    ctx.moveTo(x, top)
    ctx.lineTo(x, bottom)
  }
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.fillText(fit((xBase ? '基准 ' + xBase + ' · ' : '') + series.xLabel, width - 20), width / 2, 207)
  ctx.strokeStyle = accent
  ctx.fillStyle = accent
  ctx.lineWidth = 1.7
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  points.forEach((point, i) => {
    const x = px(point.x), y = py(point.y)
    const start = points[i - 1]?.segment !== point.segment
    if (start) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
    if (points.length <= 40 || (start && points[i + 1]?.segment !== point.segment))
      ctx.fillRect(x - 1.8, y - 1.8, 3.6, 3.6)
  })
  ctx.stroke()
}
