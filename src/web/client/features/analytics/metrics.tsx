import { useId, useMemo, useState, type CSSProperties } from 'react'
import { Bug, Clock3, CircleCheck, CirclePause, CirclePlay, CircleX, ClipboardCheck, Rocket, RotateCcw } from 'lucide-react'
import { statesFor } from '../../../../shared/workspace.mjs'
import { useApp, type Issue } from '../../core/workspace'
import { analyze, dayStart } from './analytics.mjs'

type Day = ReturnType<typeof analyze>['days'][number]

function Spark({ index, days }: { index: number; days: Day[] }) {
  const id = useId()
  const [point, setPoint] = useState<number>()
  const values = days.map((day) => (index ? day.counts[index - 1] : day.total))
  const low = Math.min(...values)
  const range = Math.max(...values) - low || 1
  const p = values.map((n) => 34 - (29 * (n - low)) / range)
  // Monotone cubic interpolation keeps steep jumps and plateaus within their real bounds.
  const slopes = p.map((value, i) => {
    const left = value - p[i - 1]
    const right = p[i + 1] - value
    return left * right > 0 ? (2 * left * right) / (left + right) : 0
  })
  const d = p.reduce((path, v, i) => {
    if (!i) return 'M0 ' + v
    const x = i * 8
    const a = p[i - 1] + slopes[i - 1] / 3
    const b = v - slopes[i] / 3
    return path + ' C' + (x - 16 / 3) + ' ' + a + ' ' + (x - 8 / 3) + ' ' + b + ' ' + x + ' ' + v
  }, '')
  return (
    <>
      <svg
        className="spark sib-spark"
        viewBox="0 0 105 44"
        preserveAspectRatio="none"
        aria-hidden
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          const x = ((event.clientX - rect.left) * 105) / rect.width
          setPoint(Math.max(0, Math.min(days.length - 1, Math.round(x / 8))))
        }}
        onPointerLeave={() => setPoint(undefined)}
      >
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity=".21" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={d + ' V44 H0Z'} fill={'url(#' + id + ')'} />
        <path
          d={d}
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
        {point !== undefined && (
          <g>
            <line x1={point * 8} x2={point * 8} y1={0} y2={44} stroke="currentColor"
              strokeDasharray="2 3" opacity=".5" />
            <circle cx={point * 8} cy={p[point]} r="4" fill="currentColor" stroke="white" />
          </g>
        )}
      </svg>
      {point !== undefined && (
        <output className="sib-spark-tip" role="tooltip">
          {new Date(days[point].time).toLocaleDateString('zh-CN')} · {values[point]} 条
        </output>
      )}
    </>
  )
}
export function Metrics({
  issues,
  active,
  choose,
  history,
}: {
  issues: Issue[]
  active?: number
  choose: (v: number) => void
  history: boolean
}) {
  const { project: { workflow } } = useApp()
  const states = statesFor(workflow)
  const icons = [Bug, Clock3, CirclePlay, ClipboardCheck, CircleCheck, RotateCcw,
    ...(workflow === 'kanban' ? [] : [Rocket]), CircleX, CirclePause]
  const today = dayStart(Date.now())
  const independent = useMemo(() => issues.filter((i) => !i.duplicateOf), [issues])
  const trend = useMemo(() => history ? analyze(issues, 14, Date.now(), workflow).days : null,
    [history, issues, today, workflow])
  return (
    <div className={'metrics workflow-' + states.length}>
      {[independent.length === issues.length ? '缺陷总数' : '去重总数', ...states].map((name, k) => {
        const Icon = name === '挂起' ? CirclePause : icons[k]
        const count = k === 0 ? independent.length : independent.filter((i) => i.state === k - 1).length
        const large = count >= 1000
        return (
          <button
            key={k}
            title={history ? undefined : name}
            aria-pressed={active === k - 1}
            className={'metric m' + k + (active === k - 1 ? ' active' : '')}
            onClick={() => choose(active === k - 1 ? -1 : k - 1)}
          >
            <span title={history ? name + ' · 近 14 日趋势' : undefined}>
              <i>
                <Icon size={16} strokeWidth={2.1} />
              </i>
              {name}
            </span>
            <b
              key={count}
              className={large ? 'sib-large-count' : undefined}
              style={large ? ({ '--digits': String(count).length } as CSSProperties) : undefined}
            >
              {count}
            </b>
            {trend && <Spark index={k} days={trend} />}
          </button>
        )
      })}
    </div>
  )
}
