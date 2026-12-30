import { useId, useMemo, useRef, useState } from 'react'
import {
  Activity, ArrowUpRight, Bug, ChevronRight, CircleCheck, CirclePlus, Copy, FolderKanban,
  House, IdCard, Inbox, Layers, ShieldCheck, UserRoundCog,
} from 'lucide-react'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { hasAccess, hasWorkspaceAccess, isAdmin } from '../../../../shared/permissions.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { acceptanceState, issueKey } from '../../../../shared/workspace.mjs'
import { useBrowse } from '../../core/journey'
import { relative, stamp } from '../../core/time'
import { useApp, type Issue, type Member, type Project } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { EditableAvatar } from './avatar-editor'
import { localDay } from '../today/tasks.mjs'
import { MemberPermissions } from './permission-management'
import { ActivityList, activityKind, issueActivity, More, ProfileIssue, recentDays, Week } from './profile-activity'
import { LoginStatus, type Account } from './user-identity'
import { UserProfile } from './user-profile'
import './user-details.css'

const tabs = [
  { id: 'home', label: '主页', icon: House },
  { id: 'activity', label: '动态', icon: Activity },
  { id: 'projects', label: '项目', icon: FolderKanban },
  { id: 'permissions', label: '权限', icon: ShieldCheck },
  { id: 'profile', label: '用户资料', icon: IdCard },
] as const
export type DetailTab = typeof tabs[number]['id']
const metrics = [
  { id: 'open', label: '未关闭', title: '负责的未关闭缺陷', icon: Bug },
  { id: 'closed', label: '已关闭', title: '负责的已关闭缺陷', icon: CircleCheck },
  { id: 'created', label: '已创建', title: '创建的缺陷', icon: CirclePlus },
] as const
type List = typeof metrics[number]['id']
const batch = 20
const preview = 5
const initialFeed = { project: 0, day: '', kind: '', query: '', limit: batch }

function collect(member: Member, projects: Project[], rows: Issue[]) {
  // Historical work remains auditable after a grant is removed; only current grants count as projects.
  const index = new Map(projectTree(projects).map(({ project }) => [project.id, {
    project, allowed: hasAccess(member, project.id), open: 0, closed: 0, created: 0, last: 0,
  }]))
  const lists: Record<List, Issue[]> = { open: [], closed: [], created: [] }
  for (const issue of rows) {
    const stats = index.get(issue.project)
    if (!stats) continue
    if (ownerIds(issue).includes(member.id)) {
      const key = issue.state === acceptanceState ? 'closed' : 'open'
      stats[key]++
      lists[key].push(issue)
    }
    if (issue.reporter === member.id) {
      stats.created++
      lists.created.push(issue)
    }
  }
  for (const list of Object.values(lists)) list.sort((a, b) => b.updated - a.updated)
  const entries = issueActivity(member.id, rows).filter(({ issue }) => index.has(issue.project))
  for (const { event, issue } of entries) {
    const stats = index.get(issue.project)!
    if (!stats.last) stats.last = event.time
  }
  const all = [...index.values()]
  return { lists, entries, index, granted: all.filter((s) => s.allowed),
    related: all.filter((s) => s.allowed || s.last || s.open || s.closed || s.created) }
}
type Details = ReturnType<typeof collect>

function ProjectFilter({ data, value, select }: {
  data: Details; value: number; select: (id: number) => void
}) {
  return <select aria-label="按项目筛选" value={value} onChange={(e) => select(Number(e.target.value))}>
    <option value={0}>全部项目</option>
    {data.related.map(({ project, allowed }) => <option key={project.id} value={project.id}>
      {project.name}{!allowed && '（已无权限）'}
    </option>)}
  </select>
}

function Projects({ member, data, visit, issues, activity }: {
  member: Member; data: Details; visit: (id: number) => void
  issues: (list: List, id: number) => void; activity: (id: number) => void
}) {
  const [{ query, pending }, filter] = useBrowse('detailProjects:' + member.id, { query: '', pending: false })
  const term = query.trim().toLowerCase()
  const visible = data.granted.filter((s) => (!pending || s.open) && s.project.name.toLowerCase().includes(term))
  return <>
    <SearchForm className="detail-tools" label="授权项目筛选" onReset={() => filter({ query: '', pending: false })}>
      <h3>授权项目 <small>{visible.length} / {data.granted.length}</small></h3>
      <span className="grow" />
      <label className="detail-check"><input type="checkbox" checked={pending}
        onChange={(e) => filter({ query, pending: e.target.checked })} />仅看有未关闭缺陷的项目</label>
      <SearchInput className="permission-search" aria-label="搜索项目" placeholder="搜索项目名称"
        value={query} onChange={query => filter({ pending, query })} />
    </SearchForm>
    <div className="detail-projects" role="table" aria-label="项目工作量">
      <div role="row" className="detail-columns">
        {['项目名称', ...metrics.map((m) => m.label), '最近动态'].map((name) =>
          <span role="columnheader" key={name}>{name}</span>)}
      </div>
      {visible.map((stats) => {
        const { project, last } = stats
        const parent = project.parentId && data.index.get(project.parentId)?.project
        return <div role="row" key={project.id}>
          <div role="cell">
            <button className="detail-project" onClick={() => visit(project.id)} aria-label={'进入项目 ' + project.name}>
              <span><FolderKanban size={18} /></span>
              <span className="truncate" title={project.name}>{project.name}
                {parent && <small className="truncate" title={parent.name}>{parent.name}</small>}
              </span>
              <ArrowUpRight size={15} />
            </button>
          </div>
          {metrics.map(({ id, label, title }) => <div role="cell" key={id}>
            <small>{label}</small>
            {stats[id] ? <button className="link" aria-label={project.name + ' · ' + title + ' ' + stats[id]}
              onClick={() => issues(id, project.id)}>{stats[id]}</button> : '0'}
          </div>)}
          <div role="cell">{last ? <button title={stamp(last)} aria-label={'查看 ' + project.name + ' 的动态'}
            onClick={() => activity(project.id)}>{relative(last)}<ChevronRight size={14} /></button> : '暂无动态'}</div>
        </div>
      })}
    </div>
    {!visible.length && <div role="status" className="empty"><FolderKanban />
      {data.granted.length ? <>没有匹配的项目
        <button className="link" onClick={() => filter({ query: '', pending: false })}>清空筛选</button>
      </> : '未分配项目'}
    </div>}
  </>
}

function Timeline({ data, today, feed, update }: {
  data: Details; today: string; feed: typeof initialFeed; update: (patch: Partial<typeof initialFeed>) => void
}) {
  const { project, kind, query, day, limit } = feed
  const { open } = useApp()
  const term = query.trim().toLowerCase()
  const matches = data.entries.filter(({ event, issue }) =>
    (!project || issue.project === project) && (!kind || activityKind(event) === kind) &&
    (!day || localDay(new Date(event.time)) === day) &&
    (!term || [issueKey(issue.id), issue.title, event.action, event.text].some((s) => s?.toLowerCase().includes(term))))
  const filtered = !!(project || term || kind || day)
  return <>
    <SearchForm className="detail-tools detail-filters" label="缺陷动态筛选" onReset={() => update(initialFeed)}>
      <SearchInput className="permission-search" aria-label="搜索缺陷动态" placeholder="搜索编号、标题或评论"
        value={query} onChange={query => update({ query })} />
      <ProjectFilter data={data} value={project} select={(id) => update({ project: id })} />
      <select value={kind} aria-label="动态类型" onChange={(e) => update({ kind: e.target.value })}>
        <option value="">全部类型</option><option value="create">创建</option><option value="move">状态流转</option>
        <option value="comment">评论</option><option value="edit">其他更新</option>
      </select>
      <input type="date" aria-label="动态日期" max={today} value={day} onChange={(e) => update({ day: e.target.value })} />
    </SearchForm>
    <div className="detail-results">
      <h3>缺陷动态 <small aria-live="polite">{matches.length} 条</small></h3>
    </div>
    <div className="profile-feed">
      <ActivityList entries={matches} limit={limit} today={today}
        project={(id) => data.index.get(id)!.project} open={(id) => open(id)} />
      {!matches.length && <div role="status" className="empty"><Inbox />{filtered ? '没有匹配的动态' : '暂无缺陷动态'}</div>}
      <More total={matches.length} limit={limit} next={() => update({ limit: limit + batch })} />
    </div>
  </>
}

export function UserDetails({ member, account, accountError, rows, tab, navigate, visitProject, close, edit, permissions }: {
  member: Member; account?: Account; accountError: string; rows: Issue[]; tab: DetailTab
  navigate: (tab: DetailTab) => void; visitProject: (id: number) => void
  close: () => void; edit: (project?: number) => void; permissions: () => void
}) {
  const { projects, open, toast } = useApp()
  const prefix = useId()
  const content = useRef<HTMLDivElement>(null)
  const data = useMemo(() => collect(member, projects, rows), [member, projects, rows])
  const today = localDay()
  const days = useMemo(() => recentDays(today, data.entries), [today, data])
  const [work, setWork] = useState<{ list: List; project: number; limit: number }>({ list: 'open', project: 0, limit: preview })
  const [feed, setFeed] = useState(initialFeed)
  const list = data.lists[work.list].filter((i) => !work.project || i.project === work.project)
  function select(next: DetailTab) {
    navigate(next)
    if (content.current) content.current.scrollTop = 0
    document.getElementById(prefix + next)?.focus({ preventScroll: true })
  }
  function showIssues(list: List, project: number) {
    setWork({ list, project, limit: preview })
    select('home')
  }
  function showActivity(project = 0, day = '') {
    setFeed({ ...initialFeed, project, day })
    select('activity')
  }
  async function copy(login: string) {
    try {
      await navigator.clipboard.writeText(login)
      toast('已复制登录账号')
    } catch {
      toast('复制失败，请手动复制登录账号')
    }
  }

  return <Modal title="用户详情" close={close}>
    <div className="user-details">
      <div className="detail-identity">
        <EditableAvatar member={member} size={60} />
        <div className="grow">
          <div className="detail-name">
            <strong className="truncate" title={member.name}>{member.name}</strong>
            <span><ShieldCheck size={14} />{member.roleName ?? member.role}</span>
            {account && !accountError && <LoginStatus disabled={account.disabled} />}
          </div>
          <div className="detail-meta">
            <span>#{member.id}</span>
            {account && <>
              <span className="truncate" title={account.login}>{account.login}</span>
              <IconButton name="复制登录账号" icon={Copy} onClick={() => copy(account.login)} />
            </>}
            <span><Layers size={14} />{hasWorkspaceAccess(member) ? '整个工作区' : data.granted.length + ' 个授权项目'}</span>
          </div>
        </div>
        <div className="detail-actions">
          <button className="btn" title="在权限管理中查看" onClick={permissions}>
            查看权限<ArrowUpRight size={15} />
          </button>
          {!isAdmin(member) && <button className="btn primary" onClick={() => edit()}><UserRoundCog size={16} />编辑权限</button>}
        </div>
      </div>
      {accountError && <div className="user-error" role="alert">登录信息{accountError}</div>}
      <SelectionGroup className="tabs detail-tabs" role="tablist" aria-label="用户详情">
        {tabs.map(({ id, label, icon: Icon }) => <button key={id} id={prefix + id} role="tab" autoFocus={tab === id}
          aria-selected={tab === id} aria-controls={prefix + 'panel'} tabIndex={tab === id ? 0 : -1}
          className={tab === id ? 'active' : ''} onClick={() => select(id)}>
          <Icon size={16} />{label}
        </button>)}
      </SelectionGroup>
      <div ref={content} className="detail-content" role="tabpanel" id={prefix + 'panel'} aria-labelledby={prefix + tab}>
        {tab === 'home' && <>
          <div className="detail-metrics">
            {metrics.map(({ id, label, icon: Icon, title }) => <button key={id} data-metric={id} title={title}
              aria-pressed={work.list === id} onClick={() => setWork({ list: id, project: 0, limit: preview })}>
              <span><Icon size={19} /></span>
              <span>{label}缺陷<strong>{data.lists[id].length}</strong></span>
            </button>)}
            <button data-metric="projects" onClick={() => select('projects')}>
              <span><FolderKanban size={19} /></span>
              <span>授权项目<strong>{data.granted.length}</strong></span>
              <ChevronRight size={15} />
            </button>
          </div>
          <div className="detail-overview">
            <div className="detail-list">
              <SearchForm className="detail-tools compact" label="用户缺陷筛选"
                onReset={() => setWork({ list: 'open', project: 0, limit: preview })}>
                <h3>{metrics.find((m) => m.id === work.list)!.title} <small>{list.length}</small></h3>
                <ProjectFilter data={data} value={work.project} select={(project) => setWork({ ...work, project, limit: preview })} />
              </SearchForm>
              {list.slice(0, work.limit).map((issue) => <ProfileIssue key={issue.id} issue={issue}
                source={data.index.get(issue.project)!.project} open={() => open(issue.id)} />)}
              <More total={list.length} limit={work.limit} next={() => setWork({ ...work, limit: work.limit + batch })} />
              {!list.length && <div className="empty" role="status"><Inbox />
                {work.project ? <>该项目下暂无匹配的缺陷
                  <button className="link" onClick={() => setWork({ ...work, project: 0 })}>查看全部项目</button>
                </> : work.list === 'open' ? '暂无未关闭缺陷' : work.list === 'closed' ? '暂无已关闭缺陷' : '暂未创建缺陷'}
              </div>}
            </div>
            <div className="detail-side">
              <Week today={today} days={days} active="" select={(day) => showActivity(0, day)} />
              <div className="detail-results">
                <h3>最近动态</h3>
                <button className="link" onClick={() => showActivity()}>查看全部<ChevronRight size={14} /></button>
              </div>
              {data.entries.slice(0, 2).map(({ issue, event, index }) =>
                <button className="detail-recent" key={issue.id + ':' + index} onClick={() => open(issue.id)}>
                  <span className="grow">
                    <span className="truncate">{event.action || (event.text ? '评论了缺陷' : '更新了缺陷')}</span>
                    <strong className="truncate" title={issue.title}>{issue.title}</strong>
                  </span>
                  <time title={stamp(event.time)}>{relative(event.time)}</time>
                </button>)}
              {!data.entries.length && <div className="empty">暂无缺陷动态</div>}
            </div>
          </div>
        </>}
        {tab === 'activity' && <Timeline data={data} today={today} feed={feed}
          update={(patch) => setFeed({ ...feed, limit: batch, ...patch })} />}
        {tab === 'projects' && <Projects member={member} data={data} visit={visitProject} issues={showIssues} activity={showActivity} />}
        {tab === 'permissions' && <MemberPermissions member={member} account={account} editRules={edit} />}
        {tab === 'profile' && <UserProfile member={member} />}
      </div>
    </div>
  </Modal>
}
