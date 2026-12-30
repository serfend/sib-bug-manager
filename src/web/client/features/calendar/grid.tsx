import { useLayoutEffect, useMemo, useRef } from 'react'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import timeGridPlugin from '@fullcalendar/timegrid'
import zhCN from '@fullcalendar/core/locales/zh-cn'
import solarLunar from 'solarlunar'
import { Repeat2 } from 'lucide-react'
import { maxDate, minDate } from '../../../../shared/calendar.mjs'
import { holidayTitle, type HolidayMap } from '../../../../shared/holidays.mjs'
import { localDay } from '../today/tasks.mjs'
import { addDays, weekStart, sources, type Entry } from './model.mjs'
import { newSchedule, type Draft } from './schedule-editor'

const plugins = [dayGridPlugin, timeGridPlugin, interactionPlugin]
const grids = { month: 'dayGridMonth', week: 'timeGridWeek', day: 'timeGridDay' }
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const festivals: Record<string, string> = {
  '01-01': '元旦', '03-08': '妇女节', '05-01': '劳动节', '06-01': '儿童节', '10-01': '国庆节',
}

export function dayLabel(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return month + '月' + date + '日 ' + weekdays[new Date(Date.UTC(year, month - 1, date)).getUTCDay()]
}

export function chineseDate(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  const lunar = solarLunar.solar2lunar(year, month, date)
  if (lunar === -1) return { full: '', short: '' }
  const eve = lunar.lMonth === 12 && (lunar.isLeap
    ? lunar.lDay === solarLunar.leapDays(lunar.lYear)
    : solarLunar.leapMonth(lunar.lYear) !== 12 && lunar.lDay === solarLunar.monthDays(lunar.lYear, 12))
  const special = eve ? '除夕' : festivals[day.slice(5)] || solarLunar.getFestivals(year, month, date)[0] || lunar.term
  return {
    full: '农历' + lunar.monthCn + lunar.dayCn + (special ? ' · ' + special : ''),
    short: special || (lunar.lDay === 1 ? lunar.monthCn : lunar.dayCn),
    special: !!special,
  }
}

function gridEvent(item: Entry) {
  const { start, end, time, finish, personal } = item
  return {
    id: item.key, title: item.title, allDay: !time, display: 'block',
    start: time ? start + 'T' + time : start,
    end: time ? (finish === '00:00' ? addDays(end, 1) : end) + 'T' + finish : addDays(end, 1),
    classNames: ['cal-' + item.source, item.done ? 'cal-done' : 'cal-active'],
    extendedProps: { item, series: personal && personal.repeat !== 'none' },
  }
}

type GridProps = {
  holidays: HolidayMap
  view: keyof typeof grids; day: string; today: string; entries: Entry[]
  select: (day: string) => void; open: (item: Entry) => void; create: (draft: Draft) => void
}

export function CalendarGrid({ view, day, today, entries, select, open, create, holidays }: GridProps) {
  const calendar = useRef<FullCalendar>(null)
  const frame = useRef<HTMLDivElement>(null)
  const anchor = view === 'month' ? day.slice(0, 7) : view === 'week' ? weekStart(day) : day
  const events = useMemo(() => entries.map(gridEvent), [entries])
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => calendar.current?.getApi().updateSize())
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])
  return <div className="cal-grid" ref={frame}>
    <FullCalendar key={view + anchor + today} ref={calendar} plugins={plugins} locale={zhCN} firstDay={1}
      initialView={grids[view]} initialDate={day} validRange={{ start: minDate, end: addDays(maxDate, 1) }}
      headerToolbar={false} height="100%" fixedWeekCount={false} expandRows
      nowIndicator scrollTime="08:00:00" slotDuration="00:30:00" slotLabelInterval="01:00"
      slotLabelFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
      eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
      dayMaxEvents events={events} eventInteractive eventMinHeight={21}
      moreLinkContent={arg => '+' + arg.num + ' 项'}
      dayHeaderContent={({ date }) => {
        if (view === 'month') return weekdays[date.getDay()]
        const value = localDay(date)
        const holiday = holidays[value]
        return <button className="cal-day-link" aria-pressed={day === value} onClick={() => select(value)}
          title={holiday && holidayTitle(holiday)}>
          {weekdays[date.getDay()]} <b>{date.getDate()}</b>
          {holiday && <em className="cal-flag" data-work={holiday.work}>{holiday.work ? '班' : '休'}</em>}
        </button>
      }}
      dayCellClassNames={({ date }) => {
        const value = localDay(date)
        const special = holidays[value]
        return [day === value ? 'cal-selected' : '', special ? special.work ? 'cal-working' : 'cal-resting' : ''].filter(Boolean)
      }}
      dayCellContent={({ date }) => {
        if (view !== 'month') return
        const value = localDay(date)
        const lunar = chineseDate(value)
        const holiday = holidays[value]
        const description = holiday && holidayTitle(holiday)
        const dots = new Set(entries.filter(i => i.start <= value && i.end >= value).map(i => i.source))
        return <button type="button" className="cal-date" aria-label={value} aria-pressed={day === value}
          title={description} aria-description={description}
          aria-current={value === today ? 'date' : undefined} onClick={() => select(value)}>
          <b>{date.getDate()}</b>
          {holiday && <em className="cal-flag" data-work={holiday.work}>{holiday.work ? '班' : '休'}</em>}
          <small data-special={holiday?.custom || lunar.special}>{holiday?.custom ? holiday.name : lunar.short}</small>
          <span className="cal-dots">{[...dots].map(source => <i key={source} className={'cal-' + source} />)}</span>
        </button>
      }}
      eventContent={({ event, timeText }) => {
        const item: Entry = event.extendedProps.item
        return <div className="cal-chip" title={sources[item.source] + ' · ' + (item.code ? item.code + ' ' : '') + item.title}>
          {timeText && <b>{timeText}</b>}
          {event.extendedProps.series && <Repeat2 size={12} />}
          <span>{event.title}</span>
        </div>
      }}
      eventClick={({ event }) => open(event.extendedProps.item)}
      dateClick={({ date }) => {
        const value = localDay(date)
        if (view === 'month') select(value)
      }}
      selectable selectMinDistance={view === 'month' ? 6 : 0}
      select={({ startStr, endStr, allDay, view: selectedView }) => {
        selectedView.calendar.unselect()
        const start = startStr.slice(0, 10)
        const end = endStr.slice(0, 10)
        select(start)
        create(allDay ? newSchedule(start, addDays(end, -1)) :
          newSchedule(start, end, startStr.slice(11, 16), endStr.slice(11, 16)))
      }}
    />
  </div>
}
