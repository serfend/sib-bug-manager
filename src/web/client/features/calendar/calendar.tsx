import { useMemo, useState } from 'react'
import { CalendarCog, ChevronDown, ChevronLeft, ChevronRight, List, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { maxDate, minDate } from '../../../../shared/calendar.mjs'
import { useBrowse } from '../../core/journey'
import type { JumpTarget } from '../../core/navigation'
import { useApp, type Issue } from '../../core/workspace'
import { IconButton, Popup, SelectionGroup } from '../../ui/controls'
import { useLocalDay } from '../today/use-local-day'
import { addDays, addMonths, calendarRange, clampDay, personalEntries, projectEntries, sources, weekStart, type Entry, type Source } from './model.mjs'
import { CalendarGrid } from './grid'
import { DayAgenda, MonthAgenda } from './agenda'
import { newSchedule, ScheduleEditor, type Draft } from './schedule-editor'
import { useSchedules } from './use-schedules'
import './calendar.css'

const views = { month: '月', week: '周', day: '日', agenda: '议程' }
type View = keyof typeof views
const defaults = { project: 0, mine: false, hideDone: false }

function periodTitle(day: string, view: View) {
  const [year, month, date] = day.split('-').map(Number)
  if (view === 'week') {
    const first = weekStart(day)
    const [y, m, d] = first.split('-').map(Number)
    const [endYear, endMonth, endDate] = addDays(first, 6).split('-').map(Number)
    return <span className="cal-week-title"><span>{y}年</span>{m}月{d}日至
      {y !== endYear && <span>{endYear}年</span>}{m !== endMonth && endMonth + '月'}{endDate}日</span>
  }
  return year + '年' + month + '月' + (view === 'day' ? date + '日' : '')
}

function DatePicker({ day, select }: { day: string; select: (value: string) => void }) {
  const [year, setYear] = useState(Number(day.slice(0, 4)))
  return <div className="cal-picker">
    <div>
      <IconButton name="上一年" icon={ChevronLeft} disabled={year <= 1901} onClick={() => setYear(year - 1)} />
      <strong>{year}年</strong>
      <IconButton name="下一年" icon={ChevronRight} disabled={year >= 2100} onClick={() => setYear(year + 1)} />
    </div>
    <div className="cal-months">
      {Array.from({ length: 12 }, (_, i) => {
        const first = year + '-' + String(i + 1).padStart(2, '0') + '-01'
        return <button key={i} aria-pressed={first.slice(0, 7) === day.slice(0, 7)} onClick={() => select(first)}>{i + 1}月</button>
      })}
    </div>
    <form onSubmit={e => {
      e.preventDefault()
      select(String(new FormData(e.currentTarget).get('date')))
    }}>
      <input type="date" name="date" aria-label="指定日期" defaultValue={day} min={minDate} max={maxDate} required />
      <button className="btn">跳转</button>
    </form>
  </div>
}

export default function Calendar({ rows, jump, issuesEnabled, plansEnabled, configure }: {
  configure?: (day: string) => void
  rows: Issue[]; jump: (target: JumpTarget) => void; issuesEnabled: boolean; plansEnabled: boolean
}) {
  const { user, projects, toast } = useApp()
  const today = useLocalDay()
  const [picked, pick] = useBrowse('calendarDay', '')
  const day = picked || today
  const [view, switchView] = useBrowse<View>('calendarView', 'month')
  const [query, search] = useBrowse('calendarSearch', '')
  const [hidden, hide] = useBrowse<Source[]>('calendarHidden', [])
  const [filters, filter] = useBrowse('calendarFilters', defaults)
  const [draft, edit] = useState<Draft>()
  const { first, last, from, to } = calendarRange(day)
  const { events, holidays, error, refresh, save } = useSchedules(user.id, from, to)
  const business = useMemo(() => projectEntries(user, projects, rows), [user, projects, rows])
  const project = projects.find(p => p.id === filters.project)
  const enabled = { personal: true, issue: issuesEnabled, plan: plansEnabled }
  const entries = useMemo(() => {
    const text = query.trim().toLowerCase()
    const items = [...business, ...personalEntries(events, from, to, holidays)]
    return items.filter(item => {
      if (item.end < from || item.start > to || hidden.includes(item.source) || !enabled[item.source]) return false
      if (project && item.project?.id !== project.id) return false
      if (filters.mine && !item.personal && !item.mine) return false
      if (filters.hideDone && item.done) return false
      return !text || [item.title, item.detail, item.code, item.project?.name, item.personal?.notes]
        .some(value => value?.toLowerCase().includes(text))
    }).sort((a, b) => a.start.localeCompare(b.start) || a.time.localeCompare(b.time) || a.key.localeCompare(b.key))
  }, [business, events, holidays, from, to, query, hidden, project, filters, issuesEnabled, plansEnabled])

  const step = (n: number) => view === 'day' || view === 'week' ?
    addDays(day, view === 'day' ? n : 7 * n) : addMonths(day, n)
  const unit = view === 'day' ? '天' : view === 'week' ? '周' : '个月'
  const select = (value: string) => pick(clampDay(value))
  const create = () => edit(newSchedule(day))
  function open(item: Entry) {
    if (item.personal) edit({ event: item.personal, original: item.personal })
    else if (item.target) jump(item.target)
  }
  const agenda = { day, today, entries, open, select, holidays, query }
  const count = Number(!!project) + Number(filters.mine) + Number(filters.hideDone)
  return <div className="calendar-page">
    <div className="cal-toolbar">
      <div className="cal-nav">
        <h1><Popup className="cal-title" name="选择日期" wide={260}
          trigger={<>{periodTitle(day, view)}<ChevronDown size={18} /></>}>
          {close => <DatePicker day={day} select={value => { select(value); close() }} />}
        </Popup></h1>
        <IconButton name={'上一' + unit} icon={ChevronLeft} disabled={day === minDate} onClick={() => select(step(-1))} />
        <IconButton name={'下一' + unit} icon={ChevronRight} disabled={day === maxDate} onClick={() => select(step(1))} />
        <button className="btn" onClick={() => pick('')}>今天</button>
      </div>
      <SelectionGroup aria-label="日历视图">
        {(Object.keys(views) as View[]).map(v => <button key={v} className={view === v ? 'selected' : ''}
          aria-pressed={view === v} onClick={() => switchView(v)}>
          {v === 'agenda' && <List size={15} />}{views[v]}
        </button>)}
      </SelectionGroup>
      <button className="btn primary" onClick={create}><Plus size={17} />新建日程</button>
    </div>
    <div className="cal-tools">
      <div className="cal-sources">
        {(Object.keys(sources) as Source[]).filter(key => enabled[key]).map(key =>
          <label key={key} className={'cal-' + key}>
            <input type="checkbox" checked={!hidden.includes(key)}
              onChange={e => hide(e.target.checked ? hidden.filter(id => id !== key) : [...hidden, key])} />
            {sources[key]}
          </label>)}
      </div>
      <label className="search">
        <Search size={16} /><input type="search" aria-label="搜索日程" placeholder="搜索日程、缺陷、测试计划"
          value={query} onChange={e => search(e.target.value)} />
      </label>
      <Popup className={'btn' + (count ? ' chosen' : '')} name="筛选日程" wide={248} align="right"
        trigger={<><SlidersHorizontal size={15} />筛选{count ? ' (' + count + ')' : ''}</>}>
        {close => <div className="cal-filters">
          <label className="field">项目
            <select value={project?.id ?? 0} onChange={e => filter({ ...filters, project: Number(e.target.value) })}>
              <option value={0}>全部项目与个人日程</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label><input type="checkbox" checked={filters.mine}
            onChange={e => filter({ ...filters, mine: e.target.checked })} />仅与我相关</label>
          <label><input type="checkbox" checked={filters.hideDone}
            onChange={e => filter({ ...filters, hideDone: e.target.checked })} />隐藏已完成</label>
          <div className="filter-footer">
            <button className="link" onClick={() => { filter(defaults); hide([]); search('') }}>重置</button>
            <button className="btn primary" onClick={close}>完成</button>
          </div>
        </div>}
      </Popup>
      {configure && <IconButton name="打开日历配置" icon={CalendarCog} onClick={() => configure(day)} />}
    </div>
    {error && <div role="alert" className="cal-error">{error}<button className="link" onClick={refresh}>重试</button></div>}
    <div className={'cal-body cal-view-' + view}>
      {view === 'agenda' ? <MonthAgenda {...agenda} day={first} last={last} select={value => { select(value); switchView('day') }} /> :
        <CalendarGrid {...agenda} view={view} create={edit} />}
      <DayAgenda {...agenda} create={create} />
    </div>
    {draft && <ScheduleEditor draft={draft} close={() => edit(undefined)}
      save={async (event, original, remove) => {
        await save(event, original, remove)
        if (!remove) {
          if (!original || event.startDate !== original.startDate) select(event.startDate)
          if (project) filter({ ...filters, project: 0 })
          if (hidden.includes('personal')) hide(hidden.filter(s => s !== 'personal'))
        }
        edit(undefined)
        toast(remove ? '日程已删除' : '日程已保存')
      }} />}
  </div>
}
