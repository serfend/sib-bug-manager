import { useMemo, useRef } from 'react'
import {
  Activity as Pulse, ArrowRightLeft, Bug, CalendarDays, ChevronRight, CirclePlus, FolderKanban,
  Inbox, KeyRound, Layers, ListTodo, Mail, MessageSquare, PencilLine, ShieldCheck, X,
} from 'lucide-react'
import { hasAccess, hasWorkspaceAccess } from '../../../../shared/permissions.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { useBrowse } from '../../core/journey'
import { myWork, pages, personal, personalFilters, profilePage, type JumpTarget } from '../../core/navigation'
import { relative, stamp } from '../../core/time'
import { useApp, type Activity, type Issue, type Member, type Project } from '../../core/workspace'
import { IconButton, SelectionGroup } from '../../ui/controls'
import { Status } from '../../ui/issue-fields'
import { MotionSettings } from '../../ui/motion'
import { Avatar } from '../../ui/people'
import { localDay } from '../today/tasks.mjs'
import './personal-profile.css'

const batch = 20
const tabs = ['缺陷动态', ...personal]
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
type Entry = { issue: Issue; event: Activity; index: number }
type ProfileProps = {
  rows: Issue[]
  jump: (target: JumpTarget) => void
  show: (name: string) => void
  online: boolean
  pinned: boolean
  savingHome: boolean
  toggleHome: () => void
}

function profileData(user: Member, projects: Project[], rows: Issue[]) {
  const visible = new Map(projects.filter((p) => hasAccess(user, p.id)).map((p) => [p.id, p]))
  const issues = rows.filter((issue) => visible.has(issue.project)).sort((a, b) => b.updated - a.updated)
  const lists = personalFilters(user.id).map((matches) => issues.filter(matches))
  const entries: Entry[] = []
  for (const issue of issues) {
    issue.history.forEach((event, index) => {
      if (event.user === user.id) entries.push({ issue, event, index })
    })
  }
  entries.sort((a, b) => b.event.time - a.event.time || b.index - a.index)
  return { visible, lists, entries }
}

function recentDays(today: string, entries: Entry[]) {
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

function dayLabel(day: string, today: string) {
  if (day === today) return '今天'
  const [year, month, date] = day.split('-')
  return (today.startsWith(year) ? '' : year + '年') + Number(month) + '月' + Number(date) + '日'
}

function Week({ days, today, active, select }: {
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

function ActivityRow({ entry, project, open }: { entry: Entry; project: Project; open: () => void }) {
  const { event, issue } = entry
  const kind = event.text ? 'comment' : event.toState != null ? 'move' :
    event.action === '创建了缺陷' ? 'create' : 'edit'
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

export function PersonalProfile({ rows, jump, show, online, pinned, savingHome, toggleHome }: ProfileProps) {
  const { user, projects, project, go } = useApp()
  const { visible, lists, entries } = useMemo(() => profileData(user, projects, rows), [user, projects, rows])
  const today = localDay()
  const days = useMemo(() => recentDays(today, entries), [today, entries])
  const [{ tab, day, limit }, setView] = useBrowse('profile', { tab: 0, day: '', limit: batch })
  const feed = useRef<HTMLDivElement>(null)
  const active = days.has(day) ? day : ''
  const events = days.get(active) ?? entries
  const list = lists[tab - 1]
  const count = list?.length ?? events.length
  const recent = events.slice(0, limit).map((entry) => ({ entry, date: localDay(new Date(entry.event.time)) }))
  function select(tab: number, day = '') {
    setView({ tab, day, limit: batch })
    feed.current?.scrollIntoView({ block: 'nearest' })
  }
  return <section className="personal-profile" aria-label={profilePage}>
    <div className="profile-identity">
      <span className="profile" title={online ? '已连接' : '连接中断'}>
        <Avatar member={user} size={80} />
        <i data-online={online} />
      </span>
      <div className="grow">
        <div className="profile-name">
          <h1 className="truncate" title={user.name}>{user.name}</h1>
          <span><ShieldCheck size={14} />{user.role}</span>
        </div>
        <div className="profile-meta">
          <span>成员 #{user.id}</span>
          <Layers size={15} />{hasWorkspaceAccess(user) ? '整个工作区' : visible.size + ' 个授权项目'}
        </div>
      </div>
      <div className="profile-actions">
        <button className="btn" onClick={() => show('邮件提醒')}><Mail size={16} />邮件提醒</button>
        <button className="btn" onClick={() => show('修改密码')}><KeyRound size={16} />修改密码</button>
      </div>
    </div>
    <div className="profile-body">
      <div className="profile-feed">
        <div ref={feed}>
          <SelectionGroup className="profile-tabs" aria-label="个人缺陷">
            {tabs.map((label, index) => <button key={label} aria-pressed={tab === index}
              onClick={() => select(index)}>
              {!index && <Pulse size={17} />}{label}{!!index && <small>{lists[index - 1].length}</small>}
            </button>)}
          </SelectionGroup>
        </div>
        {active && <div className="profile-filter">
          <CalendarDays size={15} />{dayLabel(active, today)} · {events.length} 条动态
          <IconButton name="清除日期筛选" icon={X} onClick={() => select(0)} />
        </div>}
        {!count && <div className="empty" role="status">
          <Inbox />{tab ? '暂无' + tabs[tab] + '缺陷' : '暂无缺陷动态'}
          {active ? <button className="link" onClick={() => select(0)}>查看全部动态</button> :
            <button className="link" onClick={() => go(myWork)}>前往{myWork}<ChevronRight size={14} /></button>}
        </div>}
        {list ? list.slice(0, limit).map((issue) => {
          const source = visible.get(issue.project)!
          return <button className="profile-issue" key={issue.id} onClick={() => jump({ kind: 'issue', id: issue.id })}>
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
        }) : recent.map(({ entry, date }, index) => <div key={entry.issue.id + ':' + entry.index}>
          {!active && recent[index - 1]?.date !== date &&
            <h3 className="profile-date">{dayLabel(date, today)}</h3>}
          <ActivityRow entry={entry} project={visible.get(entry.issue.project)!}
            open={() => jump({ kind: 'issue', id: entry.issue.id })} />
        </div>)}
        {count > limit && <button className="link profile-more" onClick={() => setView({ tab, day, limit: limit + batch })}>
          加载更多（{limit} / {count}）
        </button>}
      </div>
      <div className="profile-side">
        <Week days={days} today={today} active={active} select={(date) => select(0, date)} />
        <section className="profile-projects">
          <h3>我的项目<small>{visible.size}</small></h3>
          <div>
            {Array.from(visible.values(), (p) => <button key={p.id} onClick={() => jump({ kind: 'project', project: p.id })}>
              <span><FolderKanban size={16} /></span>
              <span className="truncate grow" title={p.name}>{p.name}</span>
              {project.id === p.id && <small>当前</small>}
              <ChevronRight size={15} />
            </button>)}
          </div>
        </section>
        <section className="profile-start">
          <h3>默认首页</h3>
          <SelectionGroup aria-label="默认首页">
            {[pages[1], myWork].map((label, index) => {
              const selected = pinned === !!index
              return <button key={label} className={selected ? 'selected' : ''} aria-pressed={selected}
                disabled={savingHome} onClick={() => { if (!selected) toggleHome() }}>
                {index ? <ListTodo size={15} /> : <Bug size={15} />}{label}
              </button>
            })}
          </SelectionGroup>
        </section>
        <MotionSettings />
      </div>
    </div>
  </section>
}
