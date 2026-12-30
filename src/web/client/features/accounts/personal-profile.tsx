import { useMemo, useRef } from 'react'
import {
  Activity as Pulse, Bug, CalendarDays, ChevronRight, FolderKanban,
  IdCard, Inbox, KeyRound, Layers, ListTodo, Mail, ShieldCheck, X,
} from 'lucide-react'
import { hasAccess, hasWorkspaceAccess } from '../../../../shared/permissions.mjs'
import { useBrowse } from '../../core/journey'
import { myWork, pages, personal, personalFilters, profilePage, type JumpTarget } from '../../core/navigation'
import { useApp, type Issue, type Member, type Project } from '../../core/workspace'
import { IconButton, SelectionGroup } from '../../ui/controls'
import { MotionSettings } from '../../ui/motion'
import { EditableAvatar } from './avatar-editor'
import { localDay } from '../today/tasks.mjs'
import { ActivityList, dayLabel, issueActivity, More, ProfileIssue, recentDays, Week } from './profile-activity'
import { UserProfile } from './user-profile'

const batch = 20
const tabs = ['缺陷动态', ...personal]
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
  return { visible, lists, entries: issueActivity(user.id, issues) }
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
  function select(tab: number, day = '') {
    setView({ tab, day, limit: batch })
    requestAnimationFrame(() => feed.current?.scrollIntoView({ block: 'nearest' }))
  }
  return <section className="personal-profile" aria-label={profilePage}>
    <div className="profile-identity">
      <span className="profile" title={online ? '已连接' : '连接中断'}>
        <EditableAvatar member={user} size={80} />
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
    <div className="profile-body" data-profile={tab === tabs.length}>
      <div className="profile-feed">
        <div ref={feed}>
          <SelectionGroup className="profile-tabs" aria-label="个人主页内容">
            {tabs.map((label, index) => <button key={label} aria-pressed={tab === index}
              onClick={() => select(index)}>
              {!index && <Pulse size={17} />}{label}{!!index && <small>{lists[index - 1].length}</small>}
            </button>)}
            <button aria-pressed={tab === tabs.length} onClick={() => select(tabs.length)}>
              <IdCard size={17} />用户资料
            </button>
          </SelectionGroup>
        </div>
        {tab === tabs.length ? <UserProfile key={user.id} member={user} /> : <>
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
            return <ProfileIssue key={issue.id} issue={issue} source={source}
              open={() => jump({ kind: 'issue', id: issue.id })} />
          }) : <ActivityList entries={events} limit={limit} today={today} grouped={!active}
            project={(id) => visible.get(id)!} open={(id) => jump({ kind: 'issue', id })} />}
          <More total={count} limit={limit} next={() => setView({ tab, day, limit: limit + batch })} />
        </>}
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
