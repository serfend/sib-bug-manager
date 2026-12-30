import { ArrowRightLeft, Bug, CirclePlus, MessageSquare, PencilLine } from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { relative, stamp } from '../../core/time'
import type { Activity, Issue, Project } from '../../core/workspace'
import { Status } from '../../ui/issue-fields'
import { localDay } from '../today/tasks.mjs'
import './personal-profile.css'

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
type Entry = { issue: Issue; event: Activity; index: number }

export function issueActivity(id: number, issues: Issue[]) {
  const entries: Entry[] = []
  for (const issue of issues) {
    issue.history.forEach((event, index) => {
      if (event.user === id) entries.push({ issue, event, index })
    })
  }
  entries.sort((a, b) => b.event.time - a.event.time || b.index - a.index)
  return entries
}

export function activityKind(event: Activity) {
  return event.text ? 'comment' : event.toState != null ? 'move' :
    event.action === '创建了缺陷' ? 'create' : 'edit'
}

export function recentDays(today: string, entries: Entry[]) {
  const days = new Map<string, Entry[]>()
  const date = new Date(today + 'T12:00:00')
  date.setDate(date.getDate() - 6)
  for (let i = 0; i < 7; i++) {
    days.set(localDay(date), [])
    date.setDate(date.getDate() + 1)
  }
  const start = new Date(today + 'T00:00:00')
  start.setDate(start.getDate() - 6)
  for (const entry of entries) {
    if (entry.event.time < start.getTime()) break
    days.get(localDay(new Date(entry.event.time)))?.push(entry)
  }
  return days
}

export function dayLabel(day: string, today: string) {
  if (day === today) return '今天'
  const [year, month, date] = day.split('-')
  return (today.startsWith(year) ? '' : year + '年') + Number(month) + '月' + Number(date) + '日'
}

export function Week({ days, today, active, select }: {
  days: Map<string, Entry[]>; today: string; active: string; select: (day: string) => void
}) {
  const counts = Array.from(days.values(), (list) => list.length)
  const max = Math.max(1, ...counts)
  return <section className="profile-week">
    <h3>近 7 天动态<small>{counts.reduce((a, b) => a + b, 0)} 条</small></h3>
    <div className="profile-bars" role="group" aria-label="按日期筛选缺陷动态">
      {Array.from(days, ([day, { length }]) => {
        const label = dayLabel(day, today) + ' · ' + length + ' 条动态'
        return <button key={day} title={label} aria-label={label} aria-pressed={day === active}
          disabled={!length && day !== active} data-today={day === today}
          onClick={() => select(day === active ? '' : day)}>
          <span>{length}</span>
          <i style={{ height: 'calc(var(--bar-height) * ' + length / max + ')' }} />
          <small>{day === today ? '今天' : Number(day.slice(5, 7)) + '/' + Number(day.slice(8))}</small>
        </button>
      })}
    </div>
  </section>
}

export function ActivityList({ entries, limit, today, project, open, grouped = true }: {
  entries: Entry[]; limit: number; today: string; project: (id: number) => Project
  open: (id: number) => void; grouped?: boolean
}) {
  const recent = entries.slice(0, limit).map((entry) => ({ entry, date: localDay(new Date(entry.event.time)) }))
  return recent.map(({ entry, date }, index) => <div key={entry.issue.id + ':' + entry.index}>
    {grouped && recent[index - 1]?.date !== date && <h3 className="profile-date">{dayLabel(date, today)}</h3>}
    <ActivityRow entry={entry} project={project(entry.issue.project)} open={() => open(entry.issue.id)} />
  </div>)
}

export function More({ total, limit, next }: { total: number; limit: number; next: () => void }) {
  return total > limit && <button className="link profile-more" onClick={next}>
    加载更多（{limit} / {total}）
  </button>
}

function ActivityRow({ entry, project, open }: { entry: Entry; project: Project; open: () => void }) {
  const { event, issue } = entry
  const kind = activityKind(event)
  const Icon = { comment: MessageSquare, move: ArrowRightLeft, create: CirclePlus, edit: PencilLine }[kind]
  return <button className="profile-event" onClick={open}>
    <span className="profile-symbol" data-kind={kind}><Icon size={16} /></span>
    <span className="grow">
      <span className="profile-event-info">
        <span className="truncate" title={event.action}>{event.action || (event.text ? '评论了缺陷' : '更新了缺陷')}</span>
        <span className="truncate" title={project.name}>{project.name}</span>
        <time title={stamp(event.time)}>{clock.format(event.time)}</time>
      </span>
      <span className="profile-subject"><small>{issueKey(issue.id)}</small>
        <strong className="truncate" title={issue.title}>{issue.title}</strong>
      </span>
      {event.text && <span className="profile-comment truncate">{event.text}</span>}
    </span>
  </button>
}

export function ProfileIssue({ issue, source, open }: { issue: Issue; source: Project; open: () => void }) {
  return <button className="profile-issue" onClick={open}>
    <Bug size={17} />
    <span className="grow">
      <strong className="truncate" title={issue.title}>{issue.title}</strong>
      <span className="profile-issue-info"><span>{issueKey(issue.id)}</span>
        <span className="truncate" title={source.name}>{source.name}</span>
        <time title={stamp(issue.updated)}>{relative(issue.updated)}更新</time>
      </span>
    </span>
    <Status value={issue.state} workflow={issue.workflow ?? source.workflow ?? 'legacy'} />
  </button>
}
