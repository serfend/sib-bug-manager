import { useId, useState, type PointerEvent } from 'react'
import { LocateFixed, Maximize2, Minimize2 } from 'lucide-react'
import { IconButton } from '../../ui/controls'
import { clock, format, unitIndex, units, type Metric, type Point, type Snapshot } from './monitor'

type Series = { key: Metric; label: string; color: string }
type Chart = { title: string; rate?: boolean; lines: Series[] }
export const charts: Chart[] = [
  { title: 'CPU 使用率', lines: [
    { key: 'cpu', label: '主机', color: '#326cf1' }, { key: 'service', label: '服务进程', color: '#16a99a' },
  ] },
  { title: '容量使用率', lines: [
    { key: 'memory', label: '内存', color: '#0ca77a' }, { key: 'disk', label: '硬盘', color: '#ed912c' },
  ] },
  { title: '硬盘读写', rate: true, lines: [
    { key: 'read', label: '读取', color: '#e98925' }, { key: 'write', label: '写入', color: '#4483f8' },
  ] },
  { title: '网络流量', rate: true, lines: [
    { key: 'receive', label: '接收', color: '#8159dc' }, { key: 'send', label: '发送', color: '#0ca69a' },
  ] },
]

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

type ChartProps = {
  chart: Chart; points: Point[]; step: number; peak: boolean; expanded: boolean; expand: () => void
  cursor?: number; hover: (index?: number) => void; pin: (index?: number) => void; pinned: boolean
  stats: Snapshot['summary']; inspect: (time: number) => void
}

export function ResourceChart({ chart, points, step, peak, expanded, expand, cursor, hover, pin, pinned, stats, inspect }: ChartProps) {
  const [hidden, hide] = useState<Metric>()
  const id = useId()
  const { title, lines, rate = false } = chart
  const readings = points.map(p => peak && p.peak ? p.peak : p.avg)
  const active = lines.filter(line => line.key !== hidden)
  const values = readings.flatMap(p => active.map(line => p[line.key])).filter(n => n !== null)
  const { low, top, scale, unit } = axis(values, rate, lines[0].key === 'memory')
  const end = points.length - 1
  const index = cursor === undefined ? end : Math.min(end, cursor)
  const first = points[0].time, span = points[end].time - first
  const x = (i: number) => span ? 100 * (points[i].time - first) / span : 100
  const y = (value: number) => 100 * (top - value) / (top - low)
  const at = x(index)
  const endTime = points[index].time
  const time = step === 5000 ? clock(endTime) : clock(Math.floor(endTime / step) * step) + ' 至 ' + clock(endTime)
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
          aria-label={label} title={(key === hidden ? '显示' : '隐藏') + label}
          onClick={() => hide(key === hidden ? undefined : key)}>
          <i style={{ background: color }} />{label}
          <strong>{format(readings[index][key], rate)}</strong>
        </button>)}
      </div>
      <IconButton icon={expanded ? Minimize2 : Maximize2} name={(expanded ? '还原' : '放大') + title} onClick={expand} />
    </div>
    {values.length ? <div className="ops-plot" role="slider" tabIndex={0} aria-label={title + '采样时间'}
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
              <stop stopColor={color} stopOpacity=".15" /><stop offset="1" stopColor={color} stopOpacity=".01" />
            </linearGradient></defs>
            {groups.map((group, i) => {
              const path = 'M' + group.map(p => (p.x * 10).toFixed(2) + ',' + p.y.toFixed(2)).join(' L')
              return <g key={i}>
                <path d={path + ' V100 H' + group[0].x * 10 + ' Z'} fill={'url(#' + gradient + ')'} />
                <path d={path} fill="none" vectorEffect="non-scaling-stroke" stroke={color} strokeLinejoin="round" />
              </g>
            })}
          </svg>
          {groups.map((group, i) => group.length === 1 && <i key={i}
            style={{ left: group[0].x + '%', top: group[0].y + '%' }} />)}
          {dot && <i style={{ left: dot.x + '%', top: dot.y + '%' }} />}
        </div>
      })}
      {cursor !== undefined ? <div className="ops-cursor" style={{ left: at + '%' }}>
        <time style={{ transform: 'translateX(-' + at + '%)' }}>{time}</time>
      </div> : (span ? [0, 25, 50, 75, 100] : [100]).map(t =>
        <time key={t} style={{ left: t + '%', transform: 'translateX(-' + t + '%)' }}>
          {clock(first + span * t / 100).slice(0, span >= 3600000 ? 5 : 8)}
        </time>)}
    </div> : <div className="ops-missing">{points.length === 1 && step === 5000 ? '正在采集' : '暂无可用指标'}</div>}
    {expanded && stats && <div className="ops-stats">
      <span>指标</span><span>时段均值</span><span>时段峰值</span><span>峰值时间</span>
      {lines.map(({ key, label }) => {
        const at = stats.peakAt[key]
        return <div key={key}>
          <span>{label}</span><span>{format(stats.avg[key], rate)}</span><span>{format(stats.peak[key], rate)}</span>
          {at === null ? <span>—</span> :
            <button className="link" aria-label={'定位' + label + '峰值'} title={'定位' + label + '峰值'}
              onClick={() => { hide(undefined); inspect(at) }}><LocateFixed size={14} />{clock(at)}</button>}
        </div>
      })}
    </div>}
  </section>
}
