import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  Bug,
  ChartNoAxesCombined,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  CornerDownRight,
  FolderKanban,
  FolderPlus,
  LayoutDashboard,
  Layers,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Share2,
  SquarePen,
  Star,
  UserRoundCheck,
  UsersRound,
  WifiOff,
  LogOut,
  KeyRound,
  Mail,
  Mailbox,
  PackageOpen,
} from 'lucide-react'
import { tags } from '../../../shared/workspace.mjs'
import { projectTree } from '../../../shared/project-tree.mjs'
import { canChange, hasAccess, isAdmin } from '../../../shared/permissions.mjs'
import { apiFetch, storageKey } from '../core/api'
import { pages, personal, personalFilters } from '../core/navigation'
import { Context, type Filter, type Workspace } from '../core/workspace'
import { signOut } from '../features/accounts/session'
import { Detail } from '../features/issues/detail'
import { Editor } from '../features/issues/editor'
import { Issues } from '../features/issues/issues'
import { useDesktop } from '../features/notifications/desktop'
import type { Message } from '../features/notifications/message-center'
import { relevance } from '../features/notifications/notifications.mjs'
import { IconButton, Popup, MenuItem } from '../ui/controls'
import { tagColors } from '../ui/issue-fields'
import { Avatar } from '../ui/people'
import { ProjectPages } from './project-pages'
import { WorkspaceDialog } from './workspace-dialog'
import { UpdateNotice } from '../features/updates/system-update'

export function App({ data, online, refresh }: { data: Workspace; online: boolean; refresh: () => Promise<void> }) {
  const actor = data.actor
  const projectKey = storageKey('sibProject.' + actor)
  const visibleProject = (id: number) => data.projects.find((p) => p.id === id) ?? data.projects[0]
  const [projectId, switchProject] = useState(() => visibleProject(+sessionStorage[projectKey]).id)
  const project = visibleProject(projectId)
  const parent = data.projects.find((p) => p.id === project.parentId)
  const [page, setPage] = useState(pages[1])
  const [initial, setInitial] = useState<Filter>({})
  const [viewId, reset] = useState(0)
  const [modal, show] = useState('')
  const [selected, select] = useState(+location.hash.slice(1))
  const [collapsed, collapse] = useState(false)
  const [mobile, expand] = useState(false)
  const [alert, setAlert] = useState('')
  const timer = useRef(0)
  const main = useRef<HTMLElement>(null)
  const canLeaveDialog = useRef<(() => boolean) | null>(null)
  const [now, tick] = useState(Date.now)
  useDesktop(data, actor, (target) => {
    if (target.actor && actor !== target.actor) return
    if (target.issue && target.issue === selected && !modal) return
    if (canLeaveDialog.current) {
      if (!canLeaveDialog.current()) return
    } else if (document.querySelector('.dialog input, .dialog textarea')) {
      if (!window.confirm('离开当前编辑会丢失未保存的内容。仍要打开通知吗？')) return
    }
    expand(false)
    open(target.issue)
    if (!target.issue) show('消息中心')
  })
  useEffect(() => {
    const followProject = () => {
      if (!location.hash.startsWith('#project=')) return
      const id = Number(location.hash.slice('#project='.length))
      history.replaceState(null, '', location.pathname)
      select(0)
      if (data.projects.some((p) => p.id === id)) changeProject(id)
      else toast('项目不存在或当前账号没有访问权限')
    }
    followProject()
    const checkHash = (event: HashChangeEvent) => {
      if (canLeaveDialog.current?.() === false) {
        history.replaceState(history.state, '', event.oldURL)
        return
      }
      if (location.hash.startsWith('#invite=')) return location.reload()
      select(+location.hash.slice(1))
      show('')
      followProject()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expand(false)
    }
    const interval = setInterval(() => tick(Date.now()), 30000)
    addEventListener('hashchange', checkHash)
    addEventListener('keydown', escape)
    return () => {
      removeEventListener('hashchange', checkHash)
      removeEventListener('keydown', escape)
      clearInterval(interval)
    }
  }, [data.projects])
  // Storage preserves repeated tag IDs in order. Present each tag once without changing the sync snapshot.
  const rows = useMemo(() => data.issues.map((issue) => {
    if (issue.tags.length < 2) return issue
    const unique = new Set(issue.tags)
    return unique.size === issue.tags.length ? issue : { ...issue, tags: [...unique] }
  }), [data.issues])
  const current = rows.find((i) => i.id === selected)
  useEffect(() => {
    sessionStorage[projectKey] = project.id
  }, [projectKey, project.id])
  useEffect(() => {
    if (!modal && current && current.project !== project.id) {
      changeProject(current.project)
    } else if (projectId !== project.id) {
      // Losing access must not dismiss a draft or reopen the old detail on regrant.
      switchProject(project.id)
      if (!modal && selected && !current) open(0)
    }
  }, [projectId, project.id, selected, current?.project, modal])
  const user = data.members.find((m) => m.id === actor)!
  const members = data.members.filter((m) => hasAccess(m, project.id))
  const issues = useMemo(() => rows.filter((i) => i.project === project.id), [rows, project.id])
  const messages = useMemo(() => {
    const result: Message[] = []
    for (const issue of data.issues) {
      for (const [historyIndex, event] of issue.history.entries()) {
        const reason = relevance(issue, event, user)
        if (reason) result.push({ issue, historyIndex, event, mentioned: reason === 'mention' })
      }
    }
    return result.sort((a, b) => b.event.time - a.event.time)
  }, [data.issues, user])
  const seen = data.seen[user.id] ?? now - 12 * 3600000
  const unread = messages.length > 0 && messages[0].event.time > seen
  const toast = (text: string) => {
    clearTimeout(timer.current)
    setAlert(text)
    timer.current = window.setTimeout(() => setAlert(''), 3400)
  }
  function go(name: string, filter: Filter = {}) {
    setPage(name)
    setInitial(filter)
    reset((v) => v + 1)
    expand(false)
    show('')
    main.current?.scrollTo(0, 0)
  }
  function changeProject(id: number, destination = pages[1]) {
    switchProject(id)
    go(destination)
  }
  function open(id: number) {
    show('')
    select(id)
    history.replaceState(null, '', id ? '#' + id : location.pathname)
  }
  const change: React.ContextType<typeof Context>['change'] = async (input, success, onConflict) => {
    if (!canChange(user, input.kind)) {
      toast('当前角色无权执行此操作')
      return
    }
    try {
      const result = await apiFetch('changes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, actor: user.id, project: project.id }),
      })
      const response = await result.json()
      if (!result.ok) {
        if (result.status === 409 && onConflict) onConflict()
        else toast(response.message)
        if ([409, 401, 403, 404].includes(result.status)) await refresh()
        return
      }
      await refresh()
      if (success) toast(success)
      return response.result ?? 0
    } catch {
      toast('暂时无法连接服务器，请稍后重试')
    }
  }
  function showDialog(name: string) {
    expand(false)
    show(name)
  }
  const labels = personalFilters(user.id)
  return (
    <Context.Provider
      value={{
        user,
        project,
        issues,
        members,
        directory: data.members,
        projects: data.projects,
        canLeaveDialog,
        change,
        toast,
        open,
        go,
      }}
    >
      <div className={'app' + (collapsed ? ' compact' : '') + (mobile ? ' show-nav' : '')}>
        {mobile && <div className="scrim" onClick={() => expand(false)} />}
        <aside>
          <div className="brand">
            <img src="/sib.svg" width="34" height="34" alt="" />
            <strong>SibTrack</strong>
            <IconButton
              name="收起侧栏"
              icon={PanelLeftClose}
              onClick={() => {
                if (innerWidth > 920) collapse(true)
                expand(false)
              }}
            />
          </div>
          <Popup
            name="切换项目"
            className="project"
            wide={276}
            tip={parent ? parent.name + ' / ' + project.name : project.name}
            trigger={
              <>
                <span className="project-logo">
                  <Layers size={19} />
                </span>
                <strong className="truncate">{project.name}</strong>
                <ChevronsUpDown size={15} />
              </>
            }
          >
            {(close) => (
              <>
                <div className="menu-label">项目空间</div>
                {projectTree(data.projects).map(({ project: p, depth }) => (
                  <MenuItem
                    key={p.id}
                    selected={project.id === p.id}
                    onClick={() => {
                      close()
                      changeProject(p.id)
                    }}
                  >
                    {depth ? (
                      <CornerDownRight size={16} style={{ marginLeft: Math.min(depth, 6) * 14 }} />
                    ) : <FolderKanban size={16} />}
                    <span className="project-name">{p.name}</span>
                  </MenuItem>
                ))}
                {canChange(user, 'project') && (
                  <>
                    <hr />
                    <MenuItem
                      onClick={() => {
                        close()
                        showDialog('新建项目')
                      }}
                    >
                      <Plus size={16} />
                      新建项目
                    </MenuItem>
                    <MenuItem
                      onClick={() => {
                        close()
                        showDialog('新建子项目')
                      }}
                    >
                      <FolderPlus size={16} />
                      新建子项目
                    </MenuItem>
                  </>
                )}
              </>
            )}
          </Popup>
          <nav>
            {[LayoutDashboard, Bug, Layers, ChartNoAxesCombined, UsersRound].map((Icon, i) => (
              <button className={page === pages[i] ? 'active' : ''} key={i} onClick={() => go(pages[i])}>
                <Icon />
                {pages[i]}
              </button>
            ))}
            <div className="nav-title">我的视图</div>
            {[UserRoundCheck, SquarePen, Star].map((Icon, i) => (
              <button
                className={page === personal[i] ? 'active' : ''}
                key={i}
                onClick={() => go(personal[i])}
              >
                <Icon />
                {personal[i]}
                <small>{issues.filter(labels[i]).length}</small>
              </button>
            ))}
            <div className="nav-title">常用标签</div>
            {tags.slice(0, 4).map((tag, i) => (
              <button
                key={tag}
                className={'tag-link' + (tag === page ? ' active' : '')}
                onClick={() => go(tag, { tag: i })}
              >
                <i style={{ background: tagColors[i] }} />
                {tag}
              </button>
            ))}
            <div className="nav-space" />
            <button onClick={() => showDialog('项目设置')}>
              <Settings />
              项目设置
            </button>
          </nav>
          <Popup
            name="账号菜单"
            className="account"
            wide={212}
            trigger={
              <>
                <span className="profile">
                  <Avatar member={user} size={36} />
                  <i />
                </span>
                <span className="truncate">
                  <strong>{user.name}</strong>
                  <small>{user.role}</small>
                </span>
                <ChevronsUpDown size={16} />
              </>
            }
          >
            {(close) => (
              <>
                <MenuItem
                  onClick={() => {
                    close()
                    showDialog('修改密码')
                  }}
                >
                  <KeyRound size={16} />
                  修改密码
                </MenuItem>
                <MenuItem onClick={() => {
                  close()
                  showDialog('邮件提醒')
                }}>
                  <Mail size={16} />
                  邮件提醒
                </MenuItem>
                {isAdmin(user) && (
                  <MenuItem onClick={() => {
                    close()
                    showDialog('系统邮箱')
                  }}>
                    <Mailbox size={16} />
                    系统邮箱
                  </MenuItem>
                )}
                {isAdmin(user) && (
                  <MenuItem onClick={() => {
                    close()
                    showDialog('系统更新')
                  }}>
                    <PackageOpen size={16} />
                    系统更新
                  </MenuItem>
                )}
                <MenuItem onClick={() => void signOut().catch((error) => toast(error.message))}>
                  <LogOut size={16} />
                  退出登录
                </MenuItem>
              </>
            )}
          </Popup>
        </aside>
        <div className="stage">
          <header className="topbar">
            <button className="mobile icon-btn" aria-label="展开导航" onClick={() => expand(true)}>
              <Menu size={20} />
            </button>
            {collapsed && (
              <button className="desktop icon-btn" aria-label="展开侧栏" onClick={() => collapse(false)}>
                <PanelLeftOpen size={18} />
              </button>
            )}
            <div className={parent ? 'crumbs has-parent' : 'crumbs'}>
              {parent && (
                <>
                  <button title={parent.name} onClick={() => changeProject(parent.id, pages[0])}>
                    <FolderKanban size={17} />
                    <span className="truncate">{parent.name}</span>
                  </button>
                  <ChevronRight size={14} />
                </>
              )}
              <button title={project.name} onClick={() => go(pages[0])}>
                {!parent && <FolderKanban size={17} />}
                <span className="truncate">{project.name}</span>
              </button>
              <ChevronRight size={14} />
              <strong>{page}</strong>
            </div>
            <div className="grow" />
            {!online && (
              <span className="offline" title="正在重新连接">
                <WifiOff size={16} />
              </span>
            )}
            <button className="group" title="查看团队成员" onClick={() => go(pages[4])}>
              {members.slice(0, 4).map((m) => (
                <Avatar key={m.id} member={m} size={30} />
              ))}
              {members.length > 4 && <span>+{members.length - 4}</span>}
            </button>
            <span className="divide" />
            <IconButton icon={Share2} name="分享" onClick={() => showDialog('分享')} />
            <button
              className="icon-btn bell"
              aria-label="消息中心"
              title="消息中心"
              onClick={() => showDialog('消息中心')}
            >
              <Bell size={19} />
              {unread && <i />}
            </button>
            <button
              className="icon-btn"
              aria-label="帮助中心"
              title="帮助中心"
              onClick={() => showDialog('帮助中心')}
            >
              <CircleHelp size={19} />
            </button>
          </header>
          <UpdateNotice />
          <main ref={main}>
            {page !== pages[1] && pages.includes(page) ? (
              <ProjectPages page={page} show={showDialog} rows={rows} switchProject={changeProject} />
            ) : (
              <Issues
                key={project.id + ':' + viewId}
                page={page}
                initial={initial}
                create={() => show('新建缺陷')}
              />
            )}
          </main>
        </div>
        {current && !modal && <Detail key={current.id} issue={current} close={() => open(0)} />}
        {modal === '新建缺陷' ? (
          <Editor close={() => show('')} />
        ) : (
          modal && (
            <WorkspaceDialog
              title={modal}
              close={() => show('')}
              switchProject={changeProject}
              messages={messages}
              seen={seen}
            />
          )
        )}
        {alert && (
          <div className="toast" role="status">
            {alert}
          </div>
        )}
      </div>
    </Context.Provider>
  )
}
