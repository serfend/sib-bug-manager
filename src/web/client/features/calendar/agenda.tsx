import { Bug, CalendarCheck2, CalendarPlus, ClipboardList, Clock3, Repeat2 } from 'lucide-react'
import { IconButton } from '../../ui/controls'
import { holidayTitle, type HolidayMap } from '../../../../shared/holidays.mjs'
import { chineseDate, dayLabel } from './grid'
import { addDays, sources, type Entry } from './model.mjs'

const icons = { personal: Clock3, issue: Bug, plan: ClipboardList }

function period(item: Entry) {
  const { start, end, time, finish, due } = item
  if (start !== end) return start.slice(5) + (time && ' ' + time) + ' 至 ' + end.slice(5) + (finish && ' ' + finish)
  if (time) return time + ' - ' + (finish === '00:00' ? '24:00' : finish)
  return item.personal ? '全天' : due ? '截止' : '开始'
}

type AgendaProps = {
  holidays: HolidayMap; query: string
  entries: Entry[]; today: string; day: string; open: (item: Entry) => void; select: (day: string) => void
}

function Row({ item, today, open }: Pick<AgendaProps, 'today' | 'open'> & { item: Entry }) {
  const Icon = icons[item.source]
  const late = !item.done && item.due && item.due < today
  return <button className={'cal-row cal-' + item.source} onClick={() => open(item)}>
    <span className="cal-row-info">
      <span><Icon size={14} />{period(item)}
        {item.personal && item.personal.repeat !== 'none' && <Repeat2 size={13} />}
        {late && <em>已逾期</em>}
      </span>
      <strong>{item.title}</strong>
      <small>{[item.project?.name, item.code, item.detail || sources[item.source]].filter(Boolean).join(' · ')}</small>
    </span>
  </button>
}

function Days({ entries, today, day, select, open, holidays, query, last }: AgendaProps & { last?: string }) {
  const days = new Map<string, Entry[]>()
  for (const item of entries) {
    const start = item.start < day ? day : item.start
    if (!days.has(start)) days.set(start, [])
    days.get(start)!.push(item)
  }
  if (last) for (const [date, item] of Object.entries(holidays)) {
    if (date >= day && date <= last && !days.has(date) && holidayTitle(item).includes(query.trim())) days.set(date, [])
  }
  if (!days.size) return <div className="empty"><CalendarCheck2 />本月暂无安排</div>
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => <section key={date}>
    <button className="cal-group" onClick={() => select(date)}>{dayLabel(date)}{date === today && <span>今天</span>}
      {holidays[date] && <em className="cal-day-kind" data-work={holidays[date].work}>{holidayTitle(holidays[date])}</em>}
    </button>
    {items.map(item => <Row key={item.key} item={item} today={today} open={open} />)}
  </section>)
}

export function MonthAgenda(props: AgendaProps & { last: string }) {
  const entries = props.entries.filter(item => item.end >= props.day && item.start <= props.last)
  return <div className="cal-list" aria-label="本月议程">
    <Days {...props} entries={entries} />
  </div>
}

export function DayAgenda({ create, ...props }: AgendaProps & { create: () => void }) {
  const { day, entries, today, open } = props
  const holiday = props.holidays[day]
  const items = entries.filter(item => item.start <= day && item.end >= day)
  const through = addDays(day, 7)
  const upcoming = entries.filter(item => item.start > day && item.start <= through)
  return <section className="cal-side" aria-label="当日安排">
    <div className="cal-side-head">
      <div className="grow">
        <h2>{dayLabel(day)}{day === today && <span>今天</span>}</h2>
        <small>{chineseDate(day).full}</small>
        {holiday && <div className="cal-day-kind" data-work={holiday.work}>{holidayTitle(holiday)}</div>}
      </div>
      <IconButton name="为选中日期新建日程" icon={CalendarPlus} onClick={create} />
    </div>
    <div className="cal-scroll" key={day}>
      {items.length ? items.map(item => <Row key={item.key} item={item} today={today} open={open} />)
        : <div className="cal-quiet"><CalendarCheck2 size={24} />当天暂无安排</div>}
      <div className="cal-upcoming">未来七天 <span>{upcoming.length}</span></div>
      {upcoming.length ? <Days {...props} entries={upcoming} /> : <div className="cal-quiet">暂无后续安排</div>}
    </div>
  </section>
}
