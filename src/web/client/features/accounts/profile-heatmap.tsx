import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  Activity, Bug, CalendarCheck2, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck,
  Flame, FlaskConical, TrendingUp, X,
} from 'lucide-react'
import { useBrowse } from '../../core/journey'
import type { JumpTarget } from '../../core/navigation'
import { useApp, type Issue, type Project } from '../../core/workspace'
import { IconButton, IconHint, MenuItem, Popup, SelectionGroup } from '../../ui/controls'
import { useLocalDay } from '../today/use-local-day'
import { More } from './profile-activity'
import { heatLevel, personalUsage, usageCalendar, type UsageKind } from './usage-calendar.mjs'
import './profile-heatmap.css'

const labels = { all: '全部', issue: '缺陷', test: '测试', review: '评审' }
const icons = { issue: Bug, test: FlaskConical, review: ClipboardCheck }
const kinds = Object.keys(labels) as (keyof typeof labels)[]
const levels = ['0', '1', '2 至 3', '4 至 7', '8 及以上']
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
type Calendar = ReturnType<typeof usageCalendar>
type Day = Calendar['days'][number]
type View = { year: string; kind: UsageKind | 'all'; day: string }
type Props = { rows: Issue[]; visible: Map<number, Project>; jump: (target: JumpTarget) => void }
type Scroller = RefObject<HTMLDivElement | null>

function dateLabel({ day, weekday }: Day) {
  const [year, month, date] = day.split('-')
  return year + '年' + Number(month) + '月' + Number(date) + '日 ' + weekdays[weekday]
}

const DayCell = memo(function DayCell({ date, current, selected, tabStop, select }: {
  date: Day; current: boolean; selected: boolean; tabStop: boolean; select: (day: string) => void
}) {
  const [anchor, hint] = useState<HTMLButtonElement>()
  const dismiss = () => hint(undefined)
  const { day, items, week, weekday } = date
  const label = dateLabel(date) + (current ? '（今天）' : '')
  const count = items.length + ' 次活动'
  return <>
    <button style={{ gridColumn: week + 1, gridRow: weekday + 2 }} data-day={day} data-level={heatLevel(items.length)}
      aria-label={label + ' · ' + count} aria-current={current ? 'date' : undefined} aria-pressed={selected}
      tabIndex={tabStop ? 0 : -1} onClick={() => select(selected ? '' : day)}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse' && !e.buttons) hint(e.currentTarget) }}
      onPointerLeave={dismiss} onPointerDown={dismiss} onBlur={dismiss}
      onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) hint(e.currentTarget) }} />
    {anchor && <IconHint anchor={anchor} dismiss={dismiss} text={<span className="usage-tip">
      <span>{label}</span>
      <strong><i data-level={heatLevel(items.length)} />{count}</strong>
      {!!items.length && <span>{kinds.slice(1).map((kind) => {
        const n = items.filter((item) => item.kind === kind).length
        return n ? labels[kind] + ' ' + n : ''
      }).filter(Boolean).join(' · ')}</span>}
    </span>} />}
  </>
})

function WeekPager({ scroll }: { scroll: Scroller }) {
  const [start, atStart] = useState(false)
  const [end, atEnd] = useState(false)
  useEffect(() => {
    const box = scroll.current!
    function update() {
      atStart(box.scrollLeft <= 1)
      atEnd(box.scrollLeft + box.clientWidth >= box.scrollWidth - 1)
    }
    const observer = new ResizeObserver(update)
    observer.observe(box)
    box.addEventListener('scroll', update)
    return () => {
      observer.disconnect()
      box.removeEventListener('scroll', update)
    }
  }, [scroll])
  function page(direction: number) {
    const box = scroll.current!
    box.scrollBy({ left: direction * box.clientWidth * 0.8 })
  }
  return <div className="usage-pager">
    <IconButton name="查看更早的日期" icon={ChevronLeft} disabled={start} onClick={() => page(-1)} />
    <IconButton name="查看更晚的日期" icon={ChevronRight} disabled={end} onClick={() => page(1)} />
  </div>
}

function CalendarGrid({ calendar, today, active, select, scroll }: {
  calendar: Calendar; today: string; active: string; select: (day: string) => void; scroll: Scroller
}) {
  const { days, months, weeks } = calendar
  const current = days.findIndex((date) => date.day === today)
  const last = current === -1 ? days.length - 1 : current
  const [cursor, setCursor] = useState('')
  const tabStop = cursor && cursor >= days[0].day && cursor <= days[last].day ? cursor : active || days[last].day
  useLayoutEffect(() => {
    const box = scroll.current!
    // Fit whole weeks between the two 3px gutters and keep the active day in view.
    const observer = new ResizeObserver(() => {
      const columns = Math.max(1, Math.round((box.clientWidth - 3) / 19))
      box.style.setProperty('--week-scale', String(weeks / columns))
      const cell = box.querySelector<HTMLButtonElement>('button[tabindex="0"]')
      if (cell) box.scrollLeft = cell.offsetLeft + cell.offsetWidth / 2 - box.clientWidth / 2
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [scroll, weeks, days[0].day])
  return <div className="usage-calendar">
    <div className="usage-weekdays" aria-hidden="true">
      {weekdays.map((name, index) => <span key={name}>{index % 2 ? '' : name}</span>)}
    </div>
    <div ref={scroll} className="usage-scroll">
      <div className="usage-grid" role="group" aria-label="每日活动" style={{ gridTemplateColumns: 'repeat(' + weeks + ', 1fr)' }}
        onFocus={(e) => setCursor(e.target.dataset.day!)}
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey || !(e.target instanceof HTMLButtonElement)) return
          const index = days.findIndex((date) => date.day === tabStop)
          const moves: Record<string, number> = {
            ArrowLeft: index - 7, ArrowRight: index + 7, ArrowUp: index - 1, ArrowDown: index + 1,
            Home: 0, End: last,
          }
          const next = moves[e.key]
          if (next == null) return
          e.preventDefault()
          if (next >= 0 && next <= last)
            e.currentTarget.querySelector<HTMLButtonElement>('[data-day="' + days[next].day + '"]')?.focus()
        }}>
        {months.map(({ month, week }) => <span className="usage-month" key={week}
          style={{ gridColumn: week + 1, gridRow: 1 }}>{Number(month)}月</span>)}
        {days.map((date) => date.day > today
          ? <i key={date.day} style={{ gridColumn: date.week + 1, gridRow: date.weekday + 2 }} />
          : <DayCell key={date.day} date={date} current={date.day === today} selected={date.day === active}
            tabStop={date.day === tabStop} select={select} />)}
      </div>
    </div>
  </div>
}

function DayDetails({ date, visible, jump, close }: Pick<Props, 'visible' | 'jump'> & { date: Day; close: () => void }) {
  const [limit, setLimit] = useState(5)
  const entries = useMemo(() => [...date.items].sort((a, b) => b.time - a.time), [date])
  return <section className="usage-details" aria-label="当日活动">
    <div className="usage-detail-head">
      <h3 aria-live="polite">{dateLabel(date)}<small>{entries.length ? entries.length + ' 次活动' : '暂无活动'}</small></h3>
      <IconButton name="收起当日活动" icon={X} onClick={close} />
    </div>
    {entries.slice(0, limit).map(({ kind, time, title, action, project, target }, i) => {
      const Icon = icons[kind]
      const name = visible.get(project)!.name
      return <button className="usage-entry" key={i} onClick={() => jump(target)}>
        <time>{clock.format(time)}</time>
        <span className="usage-action" data-kind={kind}><Icon size={15} /><span className="truncate" title={action}>{action}</span></span>
        <strong className="truncate" title={title}>{title}</strong>
        <span className="usage-project truncate" title={name}>{name}</span>
        <ChevronRight size={15} />
      </button>
    })}
    <More total={entries.length} limit={limit} next={() => setLimit(limit + 10)} />
  </section>
}

export function ProfileHeatmap({ rows, visible, jump }: Props) {
  const { user } = useApp()
  const today = useLocalDay()
  const root = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [view, setView] = useBrowse<View>('usage', { year: '', kind: 'all', day: '' })
  const selectDay = useCallback((day: string) => setView((prev) => ({ ...prev, day })), [setView])
  const { days, years } = useMemo(() => personalUsage(user.id, visible, rows, today), [user.id, visible, rows, today])
  const year = years.includes(view.year) ? view.year : ''
  const calendar = useMemo(() => usageCalendar(days, today, year, view.kind), [days, today, year, view.kind])
  const selected = calendar.days.find(({ day }) => day === view.day)
  const period = year ? year + ' 年' : '近一年'
  function close() {
    selectDay('')
    root.current?.querySelector<HTMLButtonElement>('.usage-grid [aria-pressed=true]')?.focus()
  }
  return <section ref={root} className="profile-usage" aria-label="使用热度" onKeyDown={(e) => {
    if (selected && e.key === 'Escape' && !e.defaultPrevented) close()
  }}>
    <div className="usage-head">
      <h2><Activity size={20} />使用热度</h2>
      <span className="usage-total" aria-live="polite">{calendar.total
        ? <><strong>{calendar.total.toLocaleString('zh-CN')}</strong> 次活动</> : '暂无活动'}</span>
      <SelectionGroup aria-label="活动类型">
        {kinds.map((kind) => <button key={kind} className={view.kind === kind ? 'selected' : ''}
          aria-pressed={view.kind === kind} onClick={() => setView({ ...view, kind })}>{labels[kind]}</button>)}
      </SelectionGroup>
      <WeekPager key={year} scroll={scroll} />
      <Popup name={'热度时间范围：' + period} className="btn usage-period" wide={144} align="right"
        trigger={<><CalendarDays size={15} />{period}<ChevronDown size={14} /></>}>
        {(dismiss) => ['', ...years].map((value) => <MenuItem key={value} selected={year === value}
          onClick={() => {
            if (value !== year) setView({ ...view, year: value, day: '' })
            dismiss()
          }}>{value ? value + ' 年' : '近一年'}</MenuItem>)}
      </Popup>
    </div>
    <CalendarGrid key={year} scroll={scroll} calendar={calendar} today={today} active={selected?.day ?? ''} select={selectDay} />
    <div className="usage-foot">
      <span><CalendarCheck2 size={15} />活跃 <strong>{calendar.active}</strong> 天</span>
      <span><Flame size={16} />最长连续 <strong>{calendar.longest}</strong> 天</span>
      <span><TrendingUp size={16} />单日最高 <strong>{calendar.peak}</strong> 次</span>
      <div className="usage-legend">少{levels.map((level, i) =>
        <i key={level} data-level={i} title={level + ' 次活动'} />)}多</div>
    </div>
    {selected && <DayDetails key={selected.day + view.kind} date={selected} visible={visible} jump={jump} close={close} />}
  </section>
}
