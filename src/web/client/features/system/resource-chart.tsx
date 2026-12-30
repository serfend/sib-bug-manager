import { useId, useState, type PointerEvent } from 'react'
import { Activity, ChartNoAxesColumn, LocateFixed, Maximize2, Minimize2 } from 'lucide-react'
import { stamp } from '../../core/time'
import { IconButton } from '../../ui/controls'
import { clock, format, unitIndex, units, type Metric, type Point, type Snapshot } from './monitor'
import { charts, monthDay, pointTime, reading, type Chart, type Series } from './resource-metrics'

function axis(values: number[], rate: boolean, capacity: boolean) {
  const high = Math.max(0, ...values)
  if (!rate) {
    const low = capacity && values.length ? Math.max(0, Math.floor((Math.min(...values) - 1) / 10) * 10) : 0
    const step = capacity ? 10 : 20
    const top = Math.min(100, Math.max(low + 10, Math.ceil((high + 1) / step) * step))
    return { low: Math.min(low, top - 10), top, scale: 1, unit: '%' }
  }
  const index = unitIndex(high), scale = 1024 ** index
  const raw = Math.max(1, high / scale * 1.06)
  const power = 10 ** Math.floor(Math.log10(raw))
  const top = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].find(n => n * power >= raw)! * power
  return { low: 0, top: top * scale, scale, unit: units[index] + '/s' }
}

type Coordinate = { x: number; y: number }
function segments(points: Point[], step: number, coords: (Coordinate | null)[]) {
  const groups: Coordinate[][] = []
  coords.forEach((position, i) => {
    if (!position) return
    if (!coords[i - 1] || points[i].time - points[i - 1].time > step * 1.8) groups.push([])
    groups.at(-1)!.push(position)
  })
  return groups
}

function Trace({ data, line }: { data: Snapshot; line: Series }) {
  const { points, step } = data
  const values = points.map(p => p.avg[line.key])
  const valid = values.filter(n => n !== null)
  if (valid.length < 2) return <>—</>
  const high = Math.max(...valid), low = Math.min(...valid)
  const start = points[0].time, span = points.at(-1)!.time - start
  const groups = segments(points, step, values.map((value, i) => value === null ? null : {
    x: 100 * (points[i].time - start) / span,
    y: high === low ? 12 : 22 - (value - low) / (high - low) * 20,
  }))
  return <svg className="ops-trace" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
    {groups.map((group, i) => group.length === 1 ?
      <circle key={i} cx={group[0].x} cy={group[0].y} r="1.6" fill={line.color} /> :
      <polyline key={i} points={group.map(p => p.x + ',' + p.y).join(' ')}
        stroke={line.color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" fill="none" />)}
  </svg>
}

export function ResourceStats({ data, chart, inspect }: {
  data: Snapshot; chart?: Chart; inspect: (time: number, chart: Chart) => void
}) {
  const { latest, summary } = data
  return <div className="ops-stats" role="table" aria-label="时段统计">
    <div role="row">
      {['指标', data.step > 5000 ? '均值趋势' : '采样趋势', '最新值', '时段均值', '时段峰值', '峰值时间'].map(name =>
        <span key={name} role="columnheader">{name}</span>)}
    </div>
    {(chart ? [chart] : charts).map(item => item.lines.map(line => {
      const { key, label, color, name } = line
      const at = summary.peakAt[key]
      const rate = !!item.rate
      const dated = data.step >= 3600000 || at != null && monthDay(at) !== monthDay(latest.time)
      return <div key={key} role="row">
        <strong role="rowheader"><i style={{ background: color }} />{name}</strong>
        <span role="cell"><Trace data={data} line={line} /></span>
        <span role="cell" data-label="最新值">{format(latest.values[key], rate)}</span>
        <span role="cell" data-label="时段均值">{format(summary.avg[key], rate)}</span>
        <span role="cell" data-label="时段峰值" data-high={!rate && (summary.peak[key] ?? 0) >= 90}>{format(summary.peak[key], rate)}</span>
        <span role="cell">{at == null ? '—' :
          <button className="link" aria-label={'定位' + label + '峰值'} title={'定位' + name + '峰值 · ' + stamp(at)}
            onClick={() => inspect(at, item)}><LocateFixed size={14} />{dated && monthDay(at) + ' '}{clock(at)}</button>}</span>
      </div>
    }))}
  </div>
}

type ChartProps = {
  chart: Chart; data: Snapshot; peak: boolean; expanded: boolean; expand: () => void
  cursor?: number; hover: (index?: number) => void; pin: (index?: number) => void; pinned: boolean
  inspect: (time: number) => void
}

export function ResourceChart({ chart, data, peak, expanded, expand, cursor, hover, pin, pinned, inspect }: ChartProps) {
  const [hidden, hide] = useState<Metric>()
  const id = useId()
  const { points, step } = data
  const { title, lines, rate = false } = chart
  const readings = points.map(p => reading(p, peak))
  const active = lines.filter(line => line.key !== hidden)
  const values = readings.flatMap(p => active.map(line => p[line.key])).filter(n => n !== null)
  const { low, top, scale, unit } = axis(values, rate, lines[0].key === 'memory')
  const end = points.length - 1
  const index = cursor === undefined ? end : Math.min(end, cursor)
  const first = points[0].time, span = points[end].time - first
  const x = (i: number) => span ? 100 * (points[i].time - first) / span : 100
  const y = (value: number) => 100 * (top - value) / (top - low)
  const at = x(index)
  const time = pointTime(points[index], step)
  const dated = step >= 3600000
  function tick(time: number) {
    if (!dated) return clock(time).slice(0, span >= 3600000 ? 5 : 8)
    return span >= 4 * 86400000 ? monthDay(time) : monthDay(time) + ' ' + clock(time).slice(0, 5)
  }
  const collecting = data.count < (rate ? 3 : 2)
  const summary = active.map(({ label, key }) => label + ' ' + format(readings[index][key], rate)).join('，')
  function nearest(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const target = (event.clientX - rect.left) / rect.width * 100
    let best = 0
    for (let i = 1; i <= end; i++) if (Math.abs(x(i) - target) < Math.abs(x(best) - target)) best = i
    return best
  }
  return <section className={'ops-chart' + (expanded ? ' enlarged' : '')} aria-label={title}>
    <div className="ops-chart-head">
      <h3>{title}{rate && !!values.length && <small>{unit}</small>}</h3>
      <div className="ops-legend">
        {lines.map(({ key, label, color }) => <button key={key} aria-pressed={key !== hidden}
          aria-label={label} title={(key === hidden ? '显示' : '隐藏') + label + ' · ' + time}
          onClick={() => hide(key === hidden ? undefined : key)}>
          <i style={{ background: color }} />{label}
          <strong>{format(readings[index][key], rate)}</strong>
        </button>)}
      </div>
      <IconButton icon={expanded ? Minimize2 : Maximize2} name={(expanded ? '还原' : '放大') + title} onClick={expand} />
    </div>
    {values.length ? <div className="ops-plot" data-dated={dated} role="slider" tabIndex={0} aria-label={title + '采样时间'}
      aria-valuemin={0} aria-valuemax={end} aria-valuenow={index} aria-valuetext={time + '，' + summary}
      onPointerMove={e => { if (e.pointerType === 'mouse' && !pinned) hover(nearest(e)) }}
      onPointerLeave={() => hover()}
      onPointerUp={e => {
        if (e.button !== 0) return
        const i = nearest(e)
        pin(pinned && index === i ? undefined : i)
      }}
      onKeyDown={e => {
        const next: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: end }
        if (e.key === 'Escape' && pinned) { e.stopPropagation(); pin(); return }
        if (!Object.hasOwn(next, e.key)) return
        e.preventDefault()
        pin(Math.max(0, Math.min(end, next[e.key])))
      }}>
      {[0, 25, 50, 75, 100].map(t => <div key={t} className="ops-grid-line" style={{ top: t + '%' }}>
        <span>{Number(((top - (top - low) * t / 100) / scale).toFixed(2))}{rate ? '' : '%'}</span>
      </div>)}
      {active.map(({ key, color }) => {
        const coords = readings.map((p, i) => p[key] === null ? null : { x: x(i), y: y(p[key]) })
        const groups = segments(points, step, coords)
        const dot = coords[index]
        const gradient = id + key
        return <div key={key} className="ops-series" style={{ color }}>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor={color} stopOpacity=".17" /><stop offset="1" stopColor={color} stopOpacity=".015" />
            </linearGradient></defs>
            {groups.map((group, i) => {
              const path = 'M' + group.map(p => (p.x * 10).toFixed(2) + ',' + p.y.toFixed(2)).join(' L')
              return <g key={i}>
                <path d={path + ' V100 H' + group[0].x * 10 + ' Z'} fill={'url(#' + gradient + ')'} />
                <path d={path} fill="none" vectorEffect="non-scaling-stroke" stroke={color} strokeWidth={2} strokeLinejoin="round" />
              </g>
            })}
          </svg>
          {groups.map((group, i) => group.length === 1 && <i key={i}
            style={{ left: group[0].x + '%', top: group[0].y + '%' }} />)}
          {dot && <i style={{ left: dot.x + '%', top: dot.y + '%' }} />}
        </div>
      })}
      {(span ? [0, 25, 50, 75, 100] : [100]).map(t =>
        <time key={t} style={{ left: t + '%', transform: 'translateX(-' + t + '%)' }}
          hidden={cursor !== undefined && Math.abs(at - t) < (step === 5000 ? 33 : 56)}>
          {tick(first + span * t / 100)}
        </time>)}
      {cursor !== undefined && <div className="ops-cursor" style={{ left: at + '%' }}>
        <time style={{ transform: 'translateX(-' + at + '%)' }}>{time}</time>
      </div>}
    </div> : <div className="ops-missing">
      {collecting ? <><Activity size={23} />等待下一次采样</> : <><ChartNoAxesColumn size={23} />暂无可用指标</>}
    </div>}
    {expanded && <ResourceStats data={data} chart={chart} inspect={at => { hide(undefined); inspect(at) }} />}
  </section>
}
