import { useState, type CSSProperties } from 'react'
import { AlarmClock, Bug, CircleCheck, Target, Timer } from 'lucide-react'
import { useBrowse } from '../../core/journey'
import { SelectionGroup } from '../../ui/controls'
import { bands } from './response.mjs'
import { departmentName, duration, percent, type Department, type Drill, type Summary } from './response-display'

type Explore = (drill: Drill) => void

export function Indicators({ stats: s, finish, explore }: { stats: Summary; finish: string; explore: Explore }) {
  const cards = [
    { label: '缺陷总数', value: s.total, note: '已响应 ' + s.responded + ' · 待响应 ' + s.pending,
      icon: Bug, color: '#3369e4', drill: {} },
    { label: '平均首次响应', value: duration(s.average), note: '中位数 ' + duration(s.median),
      icon: Timer, color: '#1581c5', drill: { subset: 'responded' } },
    { label: '响应达标率', value: percent(s.rate), note: '按时 ' + s.met + ' / 考核 ' + s.assessed,
      icon: Target, color: '#0a967c', drill: { subset: 'assessed' } },
    { label: '超时未响应', value: s.overdue, note: '最长等待 ' + duration(s.longest),
      icon: AlarmClock, color: '#dc5644', drill: { subset: 'overdue' } },
    { label: '平均' + finish + '时长', value: duration(s.meanClose), note: '已' + finish + '样本 ' + s.closed,
      icon: CircleCheck, color: '#885ed3', drill: { subset: 'closed' } },
  ] as const
  return <div className="re-indicators">
    {cards.map(({ icon: Icon, label, value, note, color, drill }) => {
      const [amount, unit] = String(value).split(' ')
      return <button key={label} onClick={() => explore(drill)} style={{ '--tone': color } as CSSProperties}>
        <span><i><Icon size={16} /></i>{label}</span>
        <strong data-warn={Icon === AlarmClock && s.overdue > 0}>{amount}{unit && <em>{unit}</em>}</strong>
        <small>{note}</small>
      </button>
    })}
  </div>
}

const metrics = [
  { key: 'average', label: '首次响应', format: duration, color: '#457bf0', subset: 'responded' },
  { key: 'rate', label: '达标率', format: percent, color: '#19aa92', subset: 'assessed' },
  { key: 'pending', label: '待响应', format: (v: number | null) => v + ' 条', color: '#e89b34', subset: 'pending' },
] as const

function Outcomes({ group, explore }: { group: Department; explore: Explore }) {
  const name = departmentName(group.department)
  const segments = [
    ['met', '按时响应', group.met, '#19aa92'],
    ['late', '超时响应', group.responded - group.met, '#ef9661'],
    ['waiting', '时限内待响应', group.pending - group.overdue, '#457bf0'],
    ['overdue', '超时未响应', group.overdue, '#ef6964'],
    ['unknown', '记录缺失', group.unknown, '#8e9cb2'],
  ] as const
  return <section className="re-comparison">
    <div className="re-head"><h3>响应结果分布</h3><small className="truncate" title={name}>{name}</small></div>
    <div className="re-bars re-outcomes">
      {segments.map(([subset, label, count, color]) => subset !== 'unknown' || count ?
        <button key={subset} disabled={!count} onClick={() => explore({ subset })}>
          <span>{label}</span>
          <span className="re-track"><i style={{ width: count / group.total * 100 + '%', background: color }} /></span>
          <b>{count} 条</b>
        </button> : null)}
    </div>
  </section>
}

function DepartmentBars({ groups, explore, target }: { groups: Department[]; explore: Explore; target: number }) {
  const [metric, select] = useBrowse('comparison', 0)
  const { key, format, color, subset } = metrics[metric]
  const items = [...groups].sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1))
  const high = key === 'rate' ? 1 : Math.max(items[0]?.[key] ?? 0, 1)
  return <section className="re-comparison">
    <div className="re-head">
      <h3>部门响应对比</h3>
      <SelectionGroup aria-label="部门对比指标">
        {metrics.map((m, i) => <button key={m.key} className={metric === i ? 'selected' : ''}
          aria-pressed={metric === i} onClick={() => select(i)}>{m.label}</button>)}
      </SelectionGroup>
    </div>
    <div className="re-caption">
      {key === 'average' ? <><i style={{ background: color }} />平均首次响应
        <i className="re-slow" />超出目标（{duration(target)}）</> :
        key === 'rate' ? '按时响应数 / 考核数' : '尚未发生首次响应的缺陷'}
    </div>
    <div className="re-bars">
      {items.map((group) => {
        const name = departmentName(group.department)
        const value = group[key]
        const slow = key === 'average' && value !== null && value > target
        return <button key={group.department} title={name + ' · ' + (value === null ? '暂无样本' : format(value))}
          onClick={() => explore({ department: group.department, subset: value === null ? undefined : subset })}>
          <span className="truncate">{name}</span>
          <span className="re-track">
            <i style={{ width: (value ?? 0) / high * 100 + '%', background: slow ? '#ef9661' : color }} />
          </span>
          <b>{format(value)}</b>
        </button>
      })}
    </div>
  </section>
}

function Distribution({ stats: { counts, responded }, explore }: { stats: Summary; explore: Explore }) {
  const [focus, highlight] = useState<number>()
  const active = focus === undefined ? undefined : bands[focus]
  const sample = focus === undefined ? responded : counts[focus]
  return <section className="re-distribution">
    <div className="re-head"><h3>首次响应时长分布</h3><small>已响应 {responded} 条</small></div>
    <div className="re-breakdown">
      <div className="re-ring">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          {!responded && <circle cx="60" cy="60" r="50" stroke="var(--line)" />}
          {counts.map((n, i) => {
            if (!n) return null
            const start = counts.slice(0, i).reduce((sum, v) => sum + v, 0) * 100 / responded
            const arc = n * 100 / responded
            const gap = n === responded ? 0 : Math.min(0.55, arc * 0.1)
            return <circle key={i} cx="60" cy="60" r="50" pathLength="100"
              stroke={bands[i].color} strokeDasharray={(arc - gap) + ' 100'} strokeDashoffset={-start - gap / 2}
              opacity={!active || focus === i ? 1 : 0.35}
              onPointerEnter={() => highlight(i)} onPointerLeave={() => highlight(undefined)}
              onClick={() => explore({ band: i })} />
          })}
        </svg>
        <span><strong>{sample}</strong><small>{active?.label ?? '已响应'}</small></span>
      </div>
      <div className="re-legend">
        {bands.map(({ label, color }, i) => <button key={label} disabled={!counts[i]}
          onPointerEnter={() => { if (counts[i]) highlight(i) }} onPointerLeave={() => highlight(undefined)}
          onFocus={() => highlight(i)} onBlur={() => highlight(undefined)}
          aria-label={label + '，' + counts[i] + ' 条'} onClick={() => explore({ band: i })}>
          <i style={{ background: color }} />{label}<b>{counts[i]}</b>
          <small>{percent(responded ? counts[i] / responded : null)}</small>
        </button>)}
      </div>
    </div>
  </section>
}

export function Charts({ stats, groups, target, explore }: {
  stats: Summary; groups: Department[]; target: number; explore: Explore
}) {
  return <div className="re-charts">
    {groups.length === 1 ? <Outcomes group={groups[0]} explore={explore} />
      : <DepartmentBars groups={groups} target={target} explore={explore} />}
    <Distribution stats={stats} explore={explore} />
  </div>
}
