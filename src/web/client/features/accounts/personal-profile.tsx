import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity as Pulse, Aperture, Bug, CalendarDays, ChevronRight, FolderKanban,
  House, Inbox, Keyboard, KeyRound, Layers, ListTodo, Mail, MessagesSquare, PanelsTopLeft, PictureInPicture2, ShieldCheck,
} from 'lucide-react'
import { hasWorkspaceAccess } from '../../../../shared/permissions.mjs'
import { useBrowse } from '../../core/journey'
import { myWork, pages, personal, personalFilters, profilePage, type JumpTarget, type ProfileSection } from '../../core/navigation'
import { useApp, type Issue, type Project } from '../../core/workspace'
import { SelectionGroup } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { MotionSettings } from '../../ui/motion'
import { momentApi, type MomentHistoryLimit } from '../moments/api'
import { EditableAvatar } from './avatar-editor'
import { localDay } from '../today/tasks.mjs'
import { ActivityList, dayLabel, issueActivity, More, ProfileIssue, recentDays, Week } from './profile-activity'
import { ProfileCounts, ProfileMenu, ProfileNavigation, useProfileProjects } from './profile-menu'
import { ProfileHeatmap } from './profile-heatmap'
import { UserProfile } from './user-profile'
import { LoginActivity } from './login-activity'
import { ShortcutSettings } from '../shortcuts/settings'
import type { ShortcutPreferences } from '../shortcuts/shortcuts'

const batch = 20
const tabs = ['缺陷动态', ...personal]
type ProfileProps = {
  section?: ProfileSection
  openSection: (section: ProfileSection, shortcut?: string) => void
  rows: Issue[]
  jump: (target: JumpTarget) => void
  show: (name: string) => void
  online: boolean
  pinned: boolean
  savingHome: boolean
  toggleHome: () => void
  floatingChat?: boolean
  setFloatingChat: (floating: boolean) => void
  shortcuts: ShortcutPreferences
}

export function PersonalProfile(props: ProfileProps) {
  const { section, openSection, rows, jump, online, pinned, show } = props
  const { user } = useApp()
  const visible = useProfileProjects()
  const [shortcut, clear] = useBrowse('profileShortcut', '')
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!shortcut) return
    // Only focus on first entry. Returning from a project restores the saved scroll position.
    const frame = requestAnimationFrame(() => {
      const target = root.current?.querySelector<HTMLElement>('[data-shortcut="' + shortcut + '"]')
      const control = target?.querySelector('button[aria-pressed=true], button:not([aria-pressed])') ?? target
      if (control instanceof HTMLElement) {
        control.focus({ preventScroll: true })
        target?.scrollIntoView({ block: 'nearest' })
      }
      clear('')
    })
    return () => cancelAnimationFrame(frame)
  }, [shortcut, clear])
  return <section ref={root} className="personal-profile" aria-label={profilePage}>
    <div className="profile-identity">
      <span className="profile" title={online ? '已连接' : '连接中断'}>
        <EditableAvatar member={user} size={80} />
        <i data-online={online} />
      </span>
      <div className="grow">
        <div className="profile-name">
          <h1 className="truncate" title={user.name}>{user.name}</h1>
          <span><ShieldCheck size={14} />{user.roleName ?? user.role}</span>
        </div>
        <div className="profile-meta">
          {user.login && <span className="truncate" title={user.login}>{user.login}</span>}
          <Layers size={15} />{hasWorkspaceAccess(user) ? '整个工作区' : visible.size + ' 个授权项目'}
        </div>
      </div>
      {section ? <ProfileNavigation section={section} openSection={openSection} /> :
        <ProfileCounts rows={rows} visible={visible} openSection={openSection} />}
    </div>
    {!section ? <>
      <ProfileHeatmap key={user.id} rows={rows} visible={visible} jump={jump} />
      <ProfileMenu projects={visible.size} pinned={pinned} floatingChat={props.floatingChat} openSection={openSection} show={show} />
    </> :
      section === 'settings' ? <ProfileSettings key={user.id} {...props} /> :
      section === 'shortcuts' ? <ShortcutSettings key={user.id} preferences={props.shortcuts} openSection={openSection} /> :
      section === 'login' ? <LoginActivity key={user.id} shortcut={shortcut} /> :
      section === 'account' ? <UserProfile key={user.id} member={user} actions={
        <button className="btn" onClick={() => show('修改密码')}><KeyRound size={15} />修改密码</button>
      } /> :
      <ProfileBusiness rows={rows} jump={jump} visible={visible} shortcut={shortcut} />}
  </section>
}

function ProfileSettings({ pinned, savingHome, toggleHome, show, floatingChat, setFloatingChat, openSection }: ProfileProps) {
  return <div className="profile-settings">
    <section className="profile-start" data-shortcut="home">
      <h3><House size={17} />默认首页</h3>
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
    <div data-shortcut="motion"><MotionSettings /></div>
    <section>
      <h3><Keyboard size={17} />快捷键</h3>
      <button className="btn" onClick={() => openSection('shortcuts')}>设置快捷键<ChevronRight size={15} /></button>
    </section>
    {floatingChat !== undefined && <section className="profile-chat" data-shortcut="chat">
      <h3><MessagesSquare size={17} />即时沟通</h3>
      <SelectionGroup aria-label="即时沟通">
        {(['页面模式', '常驻悬浮窗'] as const).map((label, index) => {
          const selected = floatingChat === !!index
          return <button key={label} className={selected ? 'selected' : ''} aria-pressed={selected}
            onClick={() => { if (!selected) setFloatingChat(!!index) }}>
            {index ? <PictureInPicture2 size={16} /> : <PanelsTopLeft size={15} />}{label}
          </button>
        })}
      </SelectionGroup>
    </section>}
    <MomentHistorySettings />
    <section>
      <h3><Mail size={17} />邮件提醒</h3>
      <button className="btn" aria-haspopup="dialog" onClick={() => show('邮件提醒')}>设置邮件提醒<ChevronRight size={15} /></button>
    </section>
  </div>
}

const historyOptions = [[3, '3 天'], [30, '30 天'], [180, '半年'], [0, '全部']] as const

function MomentHistorySettings() {
  const { user, toast } = useApp()
  const api = useMemo(() => momentApi(user.id), [user.id])
  const [limit, setLimit] = useState<MomentHistoryLimit>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (failed) return
    const controller = new AbortController()
    api.historyLimit(controller.signal).then(value => {
      if (!controller.signal.aborted) setLimit(value)
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [api, failed])
  async function select(days: MomentHistoryLimit['visibleDays']) {
    if (!limit || saving || limit.visibleDays === days) return
    setSaving(true)
    try {
      setLimit(await api.saveHistoryLimit(days))
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setSaving(false)
    }
  }
  return <section className="profile-moments" data-shortcut="moments" tabIndex={-1}>
    <h3><Aperture size={17} />朋友圈可见时间</h3>
    {failed ? <button className="link" onClick={() => setFailed(false)}>加载失败，重试</button> :
      <SelectionGroup aria-label="朋友圈可见时间" aria-busy={!limit || saving}>
        {historyOptions.map(([days, label]) => <button key={days}
          className={limit?.visibleDays === days ? 'selected' : ''} aria-pressed={limit?.visibleDays === days}
          disabled={!limit} aria-disabled={saving} onClick={() => void select(days)}>{label}</button>)}
      </SelectionGroup>}
  </section>
}

function ProfileBusiness({ rows, jump, visible, shortcut }: Pick<ProfileProps, 'rows' | 'jump'> & {
  visible: Map<number, Project>; shortcut: string
}) {
  const { user, project, go } = useApp()
  const { lists, entries } = useMemo(() => {
    const issues = rows.filter((issue) => visible.has(issue.project)).sort((a, b) => b.updated - a.updated)
    const lists = personalFilters(user.id).map((matches) => issues.filter(matches))
    return { lists, entries: issueActivity(user.id, issues) }
  }, [user.id, visible, rows])
  const today = localDay()
  const days = useMemo(() => recentDays(today, entries), [today, entries])
  const [{ tab, day, limit }, setView] = useBrowse('profile', { tab: Math.max(0, tabs.indexOf(shortcut)), day: '', limit: batch })
  const feed = useRef<HTMLDivElement>(null)
  const active = days.has(day) ? day : ''
  const events = days.get(active) ?? entries
  const list = lists[tab - 1]
  const count = list?.length ?? events.length
  function select(tab: number, day = '') {
    setView({ tab, day, limit: batch })
    requestAnimationFrame(() => feed.current?.scrollIntoView({ block: 'nearest' }))
  }
  return <div className="profile-body">
    <div className="profile-feed">
      <div ref={feed} data-shortcut={tabs[tab]}>
        <SelectionGroup className="profile-tabs" aria-label="业务内容">
          {tabs.map((label, index) => <button key={label} aria-pressed={tab === index}
            onClick={() => select(index)}>
            {!index && <Pulse size={17} />}{label}{!!index && <small>{lists[index - 1].length}</small>}
          </button>)}
        </SelectionGroup>
      </div>
      {active && <SearchForm className="profile-filter compact" label="动态日期筛选"
        resetLabel="清除日期筛选" onReset={() => select(0)}>
        <CalendarDays size={15} />{dayLabel(active, today)} · {events.length} 条动态
      </SearchForm>}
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
    </div>
    <div className="profile-side">
      <Week days={days} today={today} active={active} select={(date) => select(0, date)} />
      <section className="profile-projects" data-shortcut="projects">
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
    </div>
  </div>
}
