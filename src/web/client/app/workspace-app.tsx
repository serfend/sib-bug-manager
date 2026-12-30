import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  Aperture,
  ArrowLeft,
  BriefcaseBusiness,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  CircleCheck,
  CircleAlert,
  Info,
  CornerDownRight,
  FolderKanban,
  FolderPlus,
  ListTodo,
  Layers,
  Map as MapIcon,
  Menu,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  RotateCcw,
  Scan,
  Plus,
  Search,
  Settings,
  Share2,
  UserRound,
  WifiOff,
  LogOut,
  KeyRound,
  Mail,
  Wrench,
} from 'lucide-react'
import { initialFaultCatalog } from '../../../shared/fault-catalog.mjs'
import { navigationMenus } from '../../../shared/menu-catalog.mjs'
import { chatPageKeys } from '../../../shared/chat-content.mjs'
import { pageTag, tagTitle } from '../../../shared/issue-tags.mjs'
import { BusinessManagement } from './business-management'
import type { TestLink } from '../../../shared/workspace-types'
import { projectTree } from '../../../shared/project-tree.mjs'
import { canChange, canChat, canCreateIssue, canManageProductModels, canWriteTests, defaultRoles, hasAccess, isAdmin, isFounder } from '../../../shared/permissions.mjs'
import { apiFetch, storageKey } from '../core/api'
import {
  calendarHash, calendarPage, chatHash, chatPage, momentsHash, momentsPage, myWork, profilePage, profileRoute, profileSections, type ProfileSection,
  calendarSettings, calendarSettingsHash, systemConfig,
  knowledgePage, knowledgeHash, modelSettings, modelSettingsHash, turnSettings, turnSettingsHash,
  systemManagement, systemLogs, menuManagement, teamToolsPage, toolManagement, userManagement, businessManagement, businessSettings,
  isAccountPage, isSystemPage, operationsManagement, permissionManagement, projectManagement, projectsHash,
  architectureHash, projectArchitecture, departmentManagement, departmentsHash, menusHash,
  pages, pageTitle, personal, libraryPage, baselinePage, reviewPage, transferPage, type JumpTarget, type PlanArrival,
} from '../core/navigation'
import { BrowseMemory, destination, useJourney } from '../core/journey'
import { sourcePages, sourceRoute, sourceTypeFor } from '../core/navigation'
import { Context, useApp, type Filter, type Review, type Workspace } from '../core/workspace'
import { signOut } from '../features/accounts/session'
import { PersonalProfile } from '../features/accounts/personal-profile'
import { ProfileSummary } from '../features/accounts/profile-menu'
import { Detail } from '../features/issues/detail'
import { Editor } from '../features/issues/editor'
import { Issues } from '../features/issues/issues'
import { TeamTools } from '../features/issues/team-tools'
import { SidebarNavigation } from './project-navigation'
import { CalendarSettings, MenuManagement, ModelSettings, Operations, SystemLogs, TurnSettings } from '../features/system/menu'
import { useDesktop } from '../features/notifications/desktop'
import { capture, searchPage, shortcutActions, shortcutPage, useShortcuts } from '../features/shortcuts/shortcuts'
import { useCapture } from '../features/capture/use-capture'
import type { Message } from '../features/notifications/message-center'
import { relevance } from '../features/notifications/notifications.mjs'
import { ChunkSkeleton } from '../ui/chunk-skeleton'
import { IconButton, Popup, MenuItem, useLayer } from '../ui/controls'
import { MotionSettings } from '../ui/motion'
import { Avatar, MemberAvatar, memberCaption } from '../ui/people'
import { ProjectPages } from './project-pages'
import type { ReleasePosition } from '../features/release/quality-check'
import { WorkspaceDialog } from './workspace-dialog'
import { UpdateNotice } from '../features/updates/system-update'
import { Finder } from '../features/finder/finder'
import { libraryScopes } from '../features/issues/library-scope'
import { Today, type TodayMemory } from '../features/today/today'
import { useHomePreference } from '../features/today/home-preference'
import { projectLink } from '../features/issues/view-preferences'
import { useChat } from '../features/chat/use-chat'
import { ChatWindow, useChatWindow } from '../features/chat/chat-window'
import { PresenceAvatar, PresenceContext, PresencePicker } from '../features/chat/presence'
import { useMomentInbox } from '../features/moments/use-inbox'

const Knowledge = lazy(() => import('../features/knowledge/knowledge').catch(() => ({
  default: () => <div role="alert" className="empty">知识库加载失败
    <button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))
const DefectSources = lazy(() => import('../features/issues/defect-sources').catch(() => ({
  default: () => <div className="empty" role="alert">缺陷来源加载失败
    <button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))
const TransferPresets = lazy(() => import('../features/issues/transfer-presets').catch(() => ({
  default: () => <div className="empty" role="alert">转接预设加载失败
    <button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))
const Calendar = lazy(() => import('../features/calendar/calendar').catch(() => ({
  default: () => <div className="empty" role="alert">
    日历加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))
const Moments = lazy(() => import('../features/moments/moments').catch(() => ({
  default: () => <div className="empty" role="alert">
    朋友圈加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

const Chat = lazy(() => import('../features/chat/chat').catch(() => ({
  default: () => <div className="empty" role="alert">
    即时沟通加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

const ProjectManagement = lazy(() => import('../features/projects/project-management').catch(() => ({
  default: () => <div role="alert" className="empty">项目目录加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button></div>,
})))
const noticeIcons = { info: Info, success: CircleCheck, error: CircleAlert }
const DepartmentManagement = lazy(() => import('../features/accounts/department-management').catch(() => ({
  default: () => <div className="empty" role="alert">
    部门管理加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))
const AccountManagement = lazy(() => import('../features/accounts/account-management').catch(() => ({
  default: () => <div className="empty" role="alert">
    页面加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

function ProjectList({ choose, recent }: { choose: (id: number) => void; recent: number[] }) {
  const { projects, project } = useApp()
  const [q, search] = useState('')
  const tree = projectTree(projects)
  const query = q.trim().toLowerCase()
  // Move whole branches, not individual children, so the project tree stays intact.
  const branches: (typeof tree)[] = []
  for (const row of tree) {
    if (!row.depth) branches.push([])
    branches[branches.length - 1].push(row)
  }
  const latest = new Set<typeof tree>()
  if (projects.length > 4 && !query) {
    for (const id of recent) {
      const branch = branches.find((group) => group.some((row) => row.project.id === id))
      if (branch) latest.add(branch)
    }
  }
  const matches = branches.filter((branch) => !latest.has(branch)).flat()
    .filter(({ project: p }) => p.name.toLowerCase().includes(query))
  const item = ({ project: p, depth }: typeof tree[number]) =>
    <MenuItem key={p.id} selected={project.id === p.id} onClick={() => choose(p.id)}>
      {depth && !query ? <CornerDownRight size={16} style={{ marginLeft: Math.min(depth, 6) * 14 }} /> :
        <FolderKanban size={16} />}
      <span className="project-name">{p.name}</span>
    </MenuItem>
  return <>
    <div className="menu-label">项目空间</div>
    {projects.length > 4 && <input className="project-search" type="search" placeholder="搜索项目" aria-label="搜索项目"
      value={q} onChange={(e) => search(e.target.value)} />}
    {latest.size > 0 && <>
      <div className="menu-label">最近访问</div>
      {[...latest].flat().map(item)}
      {!!matches.length && <div className="menu-label">其他项目</div>}
    </>}
    {matches.map(item)}
    {!matches.length && !latest.size && <div className="menu-label">没有匹配的项目</div>}
  </>
}

export function App({ data, online, refresh }: { data: Workspace; online: boolean; refresh: () => Promise<void> }) {
  const actor = data.actor
  const user = data.members.find((m) => m.id === actor)!
  const projectKey = storageKey('sibProject.' + actor)
  const visibleProject = (id: number) => data.projects.find((p) => p.id === id) ?? data.projects[0]
  const { pinned, savingHome, toggleHome, favorites, toggleFavorite } = useHomePreference(actor,
    (today) => write({ screen: destination(project.id, today ? myWork : pages[1]) }, true), (text) => toast(text))
  const [dialog, show] = useState('')
  const [link, setLink] = useState<TestLink>()
  const [collapsed, collapse] = useState(false)
  const [mobile, expand] = useState(false)
  const [alert, setAlert] = useState<{ id: number; text: string; tone: keyof typeof noticeIcons }>()
  const NoticeIcon = alert && noticeIcons[alert.tone]
  const timer = useRef(0)
  const sidebar = useRef<HTMLElement>(null)
  const menu = useRef<HTMLButtonElement>(null)
  const reopen = useRef<HTMLButtonElement>(null)
  const main = useRef<HTMLElement>(null)
  useLayer(sidebar, mobile, () => expand(false), menu, false)
  useEffect(() => {
    const narrow = matchMedia('(max-width: 920px)')
    const reset = () => expand(false)
    narrow.addEventListener('change', reset)
    return () => {
      narrow.removeEventListener('change', reset)
      clearTimeout(timer.current)
    }
  }, [])
  useLayoutEffect(() => {
    if (collapsed) reopen.current?.focus({ preventScroll: true })
  }, [collapsed])
  const canLeaveDialog = useRef<(() => boolean) | null>(null)
  const pendingLink = useRef(Number(location.hash.slice(1)))
  const [now, tick] = useState(Date.now)
  const visibleIds = useMemo(() => new Set(data.projects.map((p) => p.id)), [data.projects])
  const issueIds = useMemo(() => new Set(data.issues.map((i) => i.id)), [data.issues])
  const menus = useMemo(() => navigationMenus(data.menuCatalog), [data.menuCatalog])
  const menuKey = (name: string) => personal.includes(name) || pageTag(name) >= 0 ? pages[1] : name
  const disabled = (name: string) => menus.get(menuKey(name))?.disabled
  const management = menus.get(menuManagement)
  const fallback = [pages[1], pages[0], myWork].find(key => !disabled(key) && !menus.get(key)?.hidden) ?? profilePage
  function canVisit(id: number, name: string) {
    const target = data.projects.find((p) => p.id === id)
    if (!target || !hasAccess(user, id) || disabled(name)) return false
    if (name === projectManagement || name === modelSettings || name === turnSettings) return isFounder(user)
    if (isAccountPage(name) || isSystemPage(name)) return isAdmin(user)
    if (name === libraryPage) return libraryScopes([target], user).size > 0
    return true
  }
  const { visit, enter, write, back, canBack, recent, recentProjects, changePlanTab, ownsHash } = useJourney(() => {
    const id = Number(location.hash.slice(1))
    const home = data.issues.find((i) => i.id === id)?.project ?? +sessionStorage[projectKey]
    const route = profileRoute(location.hash)
    const first = location.hash === projectsHash ? projectManagement :
      location.hash === architectureHash ? projectArchitecture :
      location.hash === menusHash ? menuManagement :
      location.hash === departmentsHash ? departmentManagement :
      location.hash === calendarHash ? calendarPage :
      location.hash === calendarSettingsHash ? calendarSettings :
      location.hash === modelSettingsHash ? modelSettings :
      location.hash === turnSettingsHash ? turnSettings :
      location.hash === knowledgeHash ? knowledgePage :
      location.hash === chatHash ? chatPage : location.hash === momentsHash ? momentsPage :
      pinned && !location.hash ? myWork : sourceRoute(location.hash) ?? pages[1]
    return { screen: { ...destination(visibleProject(home).id, first), ...route },
      selected: id || undefined }
  }, main, canLeaveDialog, (v) => visibleIds.has(v.screen.project) && (!v.selected || issueIds.has(v.selected)) &&
    canVisit(v.screen.project, v.screen.page),
    () => { show(''); expand(false) }, () => {
      write({ screen: destination(project.id, fallback) }, true)
      toast('内容已变更或当前账号没有访问权限')
    })
  const { screen, selected, review } = visit
  const { project: projectId, initial, arrival } = screen
  const accessible = canVisit(projectId, screen.page)
  const page = accessible ? screen.page : fallback
  const sourceType = sourceTypeFor(page)
  const modal = disabled(dialog) ? undefined : dialog || visit.panel
  useEffect(() => {
    if (dialog && menus.get(dialog)?.disabled) show('')
  }, [dialog, menus])
  const project = visibleProject(projectId)
  const chatWindow = useChatWindow(actor)
  const [chatRequest, setChatRequest] = useState<typeof screen>()
  const canFloat = canVisit(project.id, chatPage) && !menus.get(chatPage)?.hidden
  const floating = canFloat && chatWindow.enabled && page !== chatPage
  const chat = useChat(project.id, actor, data.members, page === chatPage || (floating && !chatWindow.minimized))
  const momentInbox = useMomentInbox(actor, page === momentsPage, data.members)
  const parent = data.projects.find((p) => p.id === project.parentId)
  const [workMemory] = useState(() => new WeakMap<typeof screen, TodayMemory>())
  if (!workMemory.has(screen)) workMemory.set(screen, {})
  useDesktop(data, actor, (target) => {
    if (target.actor && actor !== target.actor) return
    if (target.issue && target.issue === selected && !modal) return
    if (canLeaveDialog.current) {
      if (!canLeaveDialog.current()) return
    } else if (document.querySelector('.dialog input, .dialog textarea')) {
      if (!window.confirm('离开当前编辑会丢失未保存的内容。仍要打开通知吗？')) return
    }
    expand(false)
    if (target.issue) open(target.issue)
    else showDialog('消息中心')
  })
  useEffect(() => {
    const followProject = () => {
      if (!location.hash.startsWith('#project=')) return
      const id = Number(location.hash.slice('#project='.length))
      if (data.projects.some((p) => p.id === id)) write({ screen: destination(id, pages[1], projectLink()) }, true)
      else {
        history.replaceState(history.state, '', location.pathname)
        toast('项目不存在或当前账号没有访问权限')
      }
    }
    followProject()
    const checkHash = (event: HashChangeEvent) => {
      if (ownsHash()) return
      if (canLeaveDialog.current?.() === false) {
        history.replaceState(history.state, '', event.oldURL)
        return
      }
      if (location.hash.startsWith('#invite=')) return location.reload()
      if (location.hash.startsWith('#project=')) return followProject()
      if (location.hash === projectsHash) return write({ screen: destination(project.id, projectManagement) }, false, true)
      if (location.hash === architectureHash) return write({ screen: destination(project.id, projectArchitecture) }, false, true)
      if (location.hash === menusHash) return write({ screen: destination(project.id, menuManagement) }, false, true)
      if (location.hash === departmentsHash) return write({ screen: destination(project.id, departmentManagement) }, false, true)
      if (location.hash === calendarHash) return write({ screen: destination(project.id, calendarPage) }, false, true)
      if (location.hash === calendarSettingsHash) return write({ screen: destination(project.id, calendarSettings) }, false, true)
      if (location.hash === modelSettingsHash) return write({ screen: destination(project.id, modelSettings) }, false, true)
      if (location.hash === turnSettingsHash) return write({ screen: destination(project.id, turnSettings) }, false, true)
      if (location.hash === knowledgeHash) return write({ screen: destination(project.id, knowledgePage) }, false, true)
      if (location.hash === momentsHash) return write({ screen: destination(project.id, momentsPage) }, false, true)
      if (location.hash === chatHash) return write({ screen: destination(project.id, chatPage) }, false, true)
      const sourcePage = sourceRoute(location.hash)
      if (sourcePage) return write({ screen: destination(project.id, sourcePage) }, false, true)
      const route = profileRoute(location.hash)
      if (route) return write({ screen: { ...destination(project.id, profilePage), ...route } }, false, true)
      const id = Number(location.hash.slice(1))
      pendingLink.current = id
      const owner = data.issues.find((i) => i.id === id)?.project
      const target = owner && owner !== project.id ? destination(owner, pages[1]) : screen
      write({ screen: target, selected: id || undefined }, false, true)
    }
    const interval = setInterval(() => tick(Date.now()), 30000)
    addEventListener('hashchange', checkHash)
    return () => {
      removeEventListener('hashchange', checkHash)
      clearInterval(interval)
    }
  }, [data.projects, data.issues, visit])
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
    // A pasted link can precede a grant. Never revive details hidden by a later revocation.
    if (current || pendingLink.current !== selected) pendingLink.current = 0
    if (!accessible || (selected && !current && !modal && !pendingLink.current)) {
      if (modal && canLeaveDialog.current) return
      // Stay in release review, but start with the fallback project's own version IDs and browse state.
      const target = screen.page === pages[2] && canVisit(project.id, pages[2]) ? pages[2] : page
      write({ screen: destination(project.id, pageTag(target) >= 0 ? pages[1] : target) }, true)
      toast(disabled(screen.page) ? (screen.page === menuManagement && isAdmin(user)
        ? '菜单管理已禁用，可在账号菜单恢复入口' : '该菜单已禁用') : '内容已变更或当前账号没有访问权限')
    }
  }, [accessible, projectId, project.id, selected, current?.project, modal])
  const businessPage = isAccountPage(page) || page === projectManagement || page === businessSettings || page === knowledgePage
  const configPage = page === calendarSettings || page === modelSettings || page === turnSettings
  const systemPage = isSystemPage(page)
  const menuLabel = (key: string) => menus.get(key)?.label ?? pageTitle(key)
  const workspacePage = page === myWork || page === calendarPage || page === momentsPage || page === teamToolsPage || page === profilePage ||
    isAccountPage(page) || page === projectManagement || page === projectArchitecture || systemPage
  const members = data.members.filter((m) => hasAccess(m, project.id))
  const teammates = members.filter((m) => m.id !== actor)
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
  // A scheduled reminder stays unread until the recipient explicitly marks it read.
  const seen = data.seen[user.id]
  const isUnread = (event: Message['event']) => event.time > (seen ?? (event.wake ? 0 : now - 12 * 3600000))
  const unread = messages.some(({ event }) => isUnread(event))
  const toast = (text: string, tone: keyof typeof noticeIcons = 'info') => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setAlert(undefined), 3400)
    setAlert({ text, tone, id: timer.current })
  }
  function go(name: string, filter: Filter = {}) {
    if (!canVisit(project.id, name)) return toast('当前账号没有访问权限')
    if (name === profilePage) {
      if (canLeaveDialog.current?.() === false) return
      expand(false)
      if (page === profilePage) {
        if (selected || (screen.profile && visit.source === profilePage)) return back()
        if (screen.profile) write({ screen: destination(project.id, profilePage), source: visit.source }, true)
        return
      }
      return enter(destination(project.id, name), true)
    }
    enter(destination(project.id, name, filter), page === profilePage || page === businessSettings || page === chatPage ||
      (page !== name && pages.includes(page) && page !== pages[1]))
  }
  function openProfile(profile: ProfileSection, shortcut?: string) {
    expand(false)
    if (profile === screen.profile && !shortcut) return
    const next = { ...destination(project.id, profilePage), profile }
    // Switching sections keeps the business filters and a single step back to the menu.
    if (screen.profile) next.memory = new Map(screen.memory)
    if (shortcut) {
      // An explicit shortcut takes precedence over a previously visited tab.
      if (personal.includes(shortcut)) next.memory.delete('profile')
      if (profile === 'login') next.memory.delete('loginActivity')
      next.memory.set('profileShortcut', shortcut)
    }
    if (screen.profile) write({ screen: next, source: visit.source }, true)
    else enter(next, true)
  }
  function openProjectIssues(id: number, state?: number) {
    if (!canVisit(id, pages[1])) return toast('项目不存在或当前账号没有访问权限')
    enter(destination(id, pages[1], state === undefined ? projectLink() : { state }), true)
  }
  function changeProject(id: number, target = pages[1]) {
    // A just-created project may not be in the dialog's captured snapshot yet.
    if (!hasAccess(user, id)) return toast('项目不存在或当前账号没有访问权限')
    const next = destination(id, target === libraryPage && !canVisit(id, target) ? pages[0] : target)
    if (page === businessSettings && target === page) next.memory.set('catalog', screen.memory.get('catalog'))
    enter(next)
  }
  function visitPlan(target: PlanArrival, name = reviewPage) {
    if (!canVisit(target.project, name)) return toast('当前账号没有访问权限')
    if (name === reviewPage && page === reviewPage && target.project === project.id &&
      target.plan && !target.reviewIds && arrival?.reviewIds?.includes(target.plan)) {
      target = { ...target, reviewIds: arrival.reviewIds }
    }
    enter(destination(target.project, name, target.filter, target), true)
  }
  function visitSource(projectId: number, id: number) {
    const item = data.projects.find(p => p.id === projectId)?.defectSources?.find(row => row.id === id)
    if (!item || !canVisit(projectId, sourcePages[item.type])) return toast('来源不存在或当前账号没有访问权限')
    const next = destination(projectId, sourcePages[item.type])
    next.memory.set('sourceId', id)
    enter(next, true)
  }
  function open(id: number, sequence?: Review) {
    if (!id) return back()
    write({ screen, source: visit.source, selected: id, review: sequence }, !!selected)
  }
  function jump(target: JumpTarget, origin?: ReleasePosition) {
    // Resolve IDs against the latest authorized snapshot, never a cached search row.
    const unavailable = () => toast('内容已变更或当前账号没有访问权限')
    if (target.kind === 'library') {
      const library = libraryScopes(data.projects, user).get(target.project)
      if (!library) return unavailable()
      const host = library.external ? project.id : library.id
      visitPlan({ project: host, library: { project: library.id, id: target.id } }, libraryPage)
      return
    }
    const issue = target.kind === 'issue' ? rows.find((i) => i.id === target.id) : undefined
    const projectId = target.kind === 'issue' ? issue?.project : target.project
    const next = data.projects.find((p) => p.id === projectId)
    if (!next || !hasAccess(user, next.id)) return unavailable()
    if (target.kind === 'issue') return open(target.id)
    if (target.kind === 'project') return enter(destination(next.id, pages[0]), true)
    const baseline = target.kind === 'baseline' ? next.baselines?.find((b) => b.id === target.baseline) : undefined
    const planId = target.kind === 'plan' ? target.plan : baseline?.planId
    const plan = next.testPlans?.find((p) => p.id === planId)
    const caseId = target.kind === 'plan' ? target.caseId : undefined
    if (!plan || (caseId != null && !plan.cases.some((c) => c.id === caseId))) return unavailable()
    if (origin && page === pages[2]) screen.memory.set('releasePosition', origin)
    visitPlan({ project: next.id, plan: plan.id, caseId, baseline: baseline?.id },
      baseline ? baselinePage : caseId || origin ? reviewPage : pages[5])
  }
  const changeFor = (project: typeof data.projects[number]): React.ContextType<typeof Context>['change'] => async (input, success, onConflict) => {
    const library = input.kind === 'testLibrary'
    const target = library && (input.action === 'save' || input.action === 'access') ? input.project ?? project.id : project.id
    if (!canChange(user, input.kind, target) ||
        (library && (input.action === 'access' ? !isAdmin(user) :
          libraryScopes([project], user).get(target)?.access !== 'maintain' ||
          (input.action === 'plan' && !canWriteTests(user, target)))) ||
        ((input.kind === 'addProductModel' || input.kind === 'manageProductModel') && !canManageProductModels(user))) {
      toast('当前角色无权执行此操作', 'error')
      return
    }
    try {
      const result = await apiFetch('changes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...input, actor: user.id, project: target }),
      })
      const response = await result.json()
      if (!result.ok) {
        if (result.status === 409 && onConflict) onConflict()
        else toast(response.message, 'error')
        if ([409, 401, 403, 404].includes(result.status)) await refresh()
        return
      }
      await refresh()
      if (success) toast(success, 'success')
      return response.result ?? 0
    } catch {
      toast('暂时无法连接服务器，请稍后重试', 'error')
    }
  }
  function showDialog(name: string) {
    expand(false)
    if (disabled(name)) return toast('该菜单已禁用')
    if (name === '新建缺陷') setLink(undefined)
    if (name === searchPage || name === '消息中心') write({ screen, source: visit.source, panel: name, panelMemory: new Map() })
    else show(name)
  }
  function message(member: number) {
    if (disabled(chatPage)) return toast('即时沟通已禁用')
    const next = destination(project.id, chatPage)
    next.memory.set('chatMember', member)
    if (floating) {
      show('')
      setChatRequest(next)
      chatWindow.open()
      return
    }
    enter(next, true)
  }
  function renderChat(target?: typeof screen, compact?: boolean) {
    return <Suspense fallback={<ChunkSkeleton label={menuLabel(chatPage)} layout="chat" />}>
      <Chat key={project.id + ':' + target?.id} chat={chat} memory={target?.memory} compact={compact}
        expandChat={floating && chatWindow.recent ? chatWindow.open : undefined}
        visible={!current && !modal && !mobile}
        viewMoments={canVisit(project.id, momentsPage) && !menus.get(momentsPage)?.hidden ? member => {
          const next = destination(project.id, momentsPage)
          next.memory.set('momentsScope', member)
          enter(next, true)
        } : undefined} />
    </Suspense>
  }
  const chatPages = chatPageKeys.flatMap((key) => {
    const entry = menus.get(key)
    return entry && !entry.hidden && canVisit(project.id, key) ? [entry] : []
  })
  const shareCurrent = canChat(user, project.id) && !disabled(chatPage) && !menus.get(chatPage)?.hidden
    ? chatPages.find((entry) => entry.key === menuKey(page)) : undefined
  const context = { user, project, issues, members, directory: data.members, projects: data.projects, message, chatPages, shareCurrent,
    roleCatalog: data.roleCatalog ?? defaultRoles,
    faultCatalog: data.faultCatalog ?? initialFaultCatalog,
    canLeaveDialog, refresh, change: changeFor(project), toast, open, go, visitPlan, visitSource, changePlanTab }
  const detailProject = current && visibleProject(current.project)
  const detailContext = !detailProject || detailProject.id === project.id ? context : { ...context,
    project: detailProject, issues: rows.filter((i) => i.project === detailProject.id),
    members: data.members.filter((m) => hasAccess(m, detailProject.id)), change: changeFor(detailProject) }
  const section = menuKey(page)
  function navigate(name: string) {
    expand(false)
    if (!canVisit(project.id, name)) return toast('当前账号没有访问权限')
    if (name === chatPage && floating) return chatWindow.open()
    if (page === name) return
    if (name === pages[5] || name === reviewPage) return enter(recent(project.id, name) ?? destination(project.id, name))
    if (name === libraryPage || name === baselinePage) {
      const plan = recent(project.id, page === reviewPage ? reviewPage : pages[5])?.memory.get('currentPlan') as number | undefined
      return enter(destination(project.id, name, {}, { project: project.id, plan }))
    }
    enter(destination(project.id, name))
  }
  const screenshot = useCapture(toast)
  const actions = shortcutActions(menus, key => canVisit(project.id, key), isAdmin(user), canCreateIssue(user, project))
  const shortcuts = useShortcuts(actor, actions, key => {
    if (key === capture) return void screenshot.start()
    if (modal || current || canLeaveDialog.current?.() === false) return
    if (key === chatPage) {
      if (floating) return chatWindow.minimized ? chatWindow.restore() : chatWindow.minimize()
      if (page === chatPage) {
        if (chatWindow.enabled) chatWindow.minimize()
        return canBack() ? back() : navigate(fallback)
      }
    }
    if (key === shortcutPage) return openProfile('shortcuts')
    if (key === profilePage) return go(profilePage)
    if (['项目设置', '系统邮箱', '系统更新', searchPage, '消息中心', '新建缺陷', '帮助中心'].includes(key)) return showDialog(key)
    navigate(key)
  }, toast)
  const searchKey = shortcuts.keys[searchPage]?.replace('Ctrl+', 'Control+')
  return (
    <Context.Provider value={context}>
    <PresenceContext.Provider value={{ presence: online ? chat.presence : undefined, setPresence: chat.setPresence }}>
      <div className={'app' + (collapsed ? ' compact' : '') + (mobile ? ' show-nav' : '')}>
        <div className="scrim" onClick={() => expand(false)} />
        <aside ref={sidebar} id="workspace-nav" aria-label="工作区导航">
          <div className="brand">
            <IconButton
              name="收起侧栏"
              icon={PanelLeftClose}
              onClick={() => {
                if (innerWidth > 920) collapse(true)
                expand(false)
              }}
            />
            <Popup name="SibTrack 个人快捷菜单" tip="个人主页与快捷操作" className="brand-menu" wide={336}
              trigger={<>
                <img src="/sib.svg" width="34" height="34" alt="" />
                <strong>SibTrack</strong>
                <ChevronDown size={15} />
              </>}>
              {close => <ProfileSummary rows={rows} online={online} close={close} openSection={openProfile}
                show={showDialog} unread={messages.filter(({ event }) => isUnread(event)).length}
                work={!menus.get(myWork)?.hidden && !disabled(myWork) ? menuLabel(myWork) : undefined}
                create={!menus.get(pages[1])?.hidden && !disabled(pages[1]) && canCreateIssue(user, project)} />}
            </Popup>
          </div>
          <SidebarNavigation section={section} navigate={navigate} showDialog={showDialog} unread={chat.unread}
            catalog={menus}
            momentUnread={momentInbox.page?.unread ?? 0}
            favorites={favorites} toggleFavorite={toggleFavorite}
            pin={(page === myWork || pinned) && <IconButton icon={pinned ? PinOff : Pin} onClick={toggleHome} disabled={savingHome}
              name={pinned ? '恢复缺陷管理首页' : '将我的工作台设为首页'} aria-pressed={pinned} />}>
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
                  <ProjectList recent={recentProjects()} choose={(id) => {
                    close()
                    if (id !== project.id || workspacePage) changeProject(id, workspacePage ? pages[0] : section)
                  }} />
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
          </SidebarNavigation>
          <div className="account">
            <button className="account-home" aria-label={profilePage} title={profilePage}
              aria-current={page === profilePage ? 'page' : undefined} onClick={() => go(profilePage)}>
              <PresenceAvatar member={user} size={36} title={profilePage} />
              <span className="truncate">
                <strong>{user.name}</strong>
                <small className="truncate" title={memberCaption(user)}>{memberCaption(user)}</small>
              </span>
            </button>
            <Popup
              name="账号菜单"
              className="icon-btn account-menu"
              tip="账号菜单"
              align="right"
              wide={212}
              trigger={<ChevronsUpDown size={16} />}
            >
              {(close) => (
                <>
                  <MenuItem onClick={() => { close(); go(profilePage) }}>
                    <UserRound size={16} />
                    {profilePage}
                  </MenuItem>
                  {chat.presence && !disabled(chatPage) && <PresencePicker accountMenu={close} />}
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
                  <MotionSettings />
                  {isAdmin(user) && (management?.hidden || management?.disabled) &&
                    <MenuItem onClick={() => {
                      close()
                      void context.change({ kind: 'menu', action: 'recover', rev: data.menuCatalog?.rev ?? 0 },
                        '菜单管理入口已恢复')
                    }}><RotateCcw size={16} />恢复菜单管理入口</MenuItem>}
                  <MenuItem onClick={() => void signOut().catch((error) => toast(error.message))}>
                    <LogOut size={16} />
                    退出登录
                  </MenuItem>
                </>
              )}
            </Popup>
          </div>
        </aside>
        <div className="stage" inert={mobile}>
          <header className="topbar">
            <button ref={menu} className="mobile icon-btn" aria-label="展开导航" aria-controls="workspace-nav"
              aria-expanded={mobile} onClick={() => expand(true)}>
              <Menu size={20} />
              {chat.unread > 0 && page !== chatPage && !disabled(chatPage) && !menus.get(chatPage)?.hidden &&
                <i className="chat-indicator" aria-label={chat.unread + ' 条未读消息'} />}
            </button>
            {collapsed && (
              <button ref={reopen} className="desktop icon-btn" aria-label="展开侧栏" aria-controls="workspace-nav"
                onClick={() => {
                  collapse(false)
                  requestAnimationFrame(() => sidebar.current?.querySelector<HTMLElement>('.brand .icon-btn')?.focus({ preventScroll: true }))
                }}>
                <PanelLeftOpen size={18} />
              </button>
            )}
            {screen.profile ? <button className="back-link" aria-label="返回个人主页" title="返回个人主页"
              onClick={() => go(profilePage)}><ArrowLeft size={17} /><span>{profilePage}</span></button> :
              visit.source && <button className="back-link" aria-label={'返回' + visit.source} title={'返回' + visit.source}
              onClick={back}><ArrowLeft size={17} /><span>返回{visit.source}</span></button>}
            {detailProject && detailProject !== project ?
              <div className="crumbs"><FolderKanban size={17} /><span className="truncate">{detailProject.name}</span></div> :
              page === myWork ? <div className="crumbs"><ListTodo size={17} /><strong className="truncate">{menuLabel(page)}</strong></div> :
              page === calendarPage ? <div className="crumbs"><CalendarDays size={17} /><strong className="truncate">{menuLabel(page)}</strong></div> :
              page === projectArchitecture ? <div className="crumbs"><MapIcon size={17} /><strong className="truncate">{menuLabel(page)}</strong></div> :
              page === momentsPage ? <div className="crumbs"><Aperture size={17} /><strong className="truncate">{menuLabel(page)}</strong></div> :
              page === teamToolsPage ? <div className="crumbs"><Wrench size={17} /><strong className="truncate">{menuLabel(page)}</strong></div> :
              page === profilePage ? <div className="crumbs">{screen.profile ?
                <><ChevronRight className="profile-separator" size={14} /><strong>{profileSections[screen.profile]}</strong></> :
                <><UserRound size={17} /><strong>{profilePage}</strong></>}</div> :
              businessPage || systemPage ? <div className={configPage ? 'crumbs holiday-crumb' : 'crumbs'}>
                {businessPage ? <><BriefcaseBusiness size={17} /><span className="truncate">{menuLabel(businessManagement)}</span></> : <><Settings size={17} /><span className="truncate">{systemManagement}</span></>}
                {configPage && <><ChevronRight size={14} /><span className="truncate">{menuLabel(systemConfig)}</span></>}
                <ChevronRight size={14} />
                <strong className="truncate">{menuLabel(page)}</strong></div> :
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
              <strong className="truncate">{tagTitle(menuLabel(page), project.tagCatalog)}</strong>
            </div>}
            <div className="grow" />
            {!online && (
              <span className="offline" title="正在重新连接">
                <WifiOff size={16} />
              </span>
            )}
            <button className="work-find" aria-label={searchPage} title={searchPage}
              aria-keyshortcuts={searchKey?.startsWith('Control+') ? searchKey + ' ' + searchKey.replace('Control+', 'Meta+') : searchKey || undefined}
              onClick={() => showDialog(searchPage)}>
              <Search size={17} /><span>{searchPage}</span>
            </button>
            {!workspacePage && !businessPage && <><div className="group">
              <MemberAvatar member={user} size={30} />
              {!!teammates.length && <button title="查看项目成员" aria-label="查看项目成员" onClick={() => navigate(pages[4])}>
                {teammates.slice(0, 3).map((m) => <Avatar key={m.id} member={m} size={30} />)}
                {teammates.length > 3 && <span>+{teammates.length - 3}</span>}
              </button>}
            </div>
            <span className="divide" />
            <IconButton icon={Share2} name="分享" title={'分享项目：' + project.name} onClick={() => showDialog('分享')} /></>}
            {collapsed && page !== chatPage && !menus.get(chatPage)?.hidden &&
              <IconButton className="icon-btn bell desktop" name="打开即时沟通" disabled={disabled(chatPage)}
              icon={MessagesSquare} onClick={() => navigate(chatPage)}>{chat.unread > 0 && <i />}</IconButton>}
            <IconButton className="icon-btn capture-trigger" name={capture} icon={Scan} onClick={screenshot.start} />
            <IconButton className="icon-btn bell" name="消息中心" icon={Bell} onClick={() => showDialog('消息中心')}>
              {unread && <i />}
            </IconButton>
            <IconButton name="帮助中心" icon={CircleHelp} onClick={() => showDialog('帮助中心')} />
          </header>
          <UpdateNotice />
          <BrowseMemory.Provider value={screen.memory}>
          <main key={screen.id} ref={main} className={page === chatPage ? 'chat-stage' : undefined}>
            {page === chatPage ? renderChat(screen) :
              page === myWork ? <Today key={screen.id} rows={rows} jump={jump} active={!current} memory={workMemory.get(screen)} /> :
              page === calendarPage ? <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} />}>
                <Calendar key={actor} rows={rows} jump={jump} issuesEnabled={!disabled(pages[1])} plansEnabled={!disabled(pages[5])}
                  configure={canVisit(project.id, calendarSettings) && !menus.get(calendarSettings)?.hidden ? day => {
                    const next = destination(project.id, calendarSettings)
                    next.memory.set('holidayDate', day)
                    enter(next, true)
                  } : undefined} />
              </Suspense> :
              page === momentsPage ? <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} layout="feed" />}>
                <Moments key={actor} inbox={momentInbox} />
              </Suspense> :
              page === profilePage ? <PersonalProfile rows={rows} jump={jump} show={showDialog} online={online}
                section={screen.profile} openSection={openProfile} shortcuts={shortcuts}
                floatingChat={canFloat ? chatWindow.enabled : undefined} setFloatingChat={chatWindow.setEnabled}
                pinned={pinned} savingHome={savingHome} toggleHome={toggleHome} /> :
              page === projectArchitecture ? <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} layout="projects" />}>
                <ProjectManagement rows={rows} browse={{ recent: recentProjects(), jump, menus }}
                  visit={(id, module) => {
                    const name = module ?? [...pages, chatPage].find(key => !disabled(key) && !menus.get(key)?.hidden)
                    if (!name) return toast('当前没有可进入的项目页面')
                    if (!canVisit(id, name)) return toast('项目不存在或当前账号没有访问权限')
                    enter(destination(id, name), true)
                  }} />
              </Suspense> :
              page === projectManagement && isFounder(user) ? <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} layout="projects" />}>
                <ProjectManagement rows={rows} changeFor={changeFor} visit={(id) => jump({ kind: 'project', project: id })} />
              </Suspense> :
              page === knowledgePage ? <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} layout="directory" />}>
                <Knowledge key={project.id}>
                  {(close) => <ProjectList recent={recentProjects()} choose={id => {
                    close()
                    if (id !== project.id) changeProject(id, knowledgePage)
                  }} />}
                </Knowledge>
              </Suspense> :
              page === businessSettings ? <BusinessManagement>
                {(close) => <ProjectList recent={recentProjects()} choose={(id) => {
                  close()
                  if (id !== project.id) changeProject(id, businessSettings)
                }} />}
              </BusinessManagement> :
              sourceType ? <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} layout="directory" />}>
                <DefectSources key={screen.id} type={sourceType} title={menuLabel(page)} />
              </Suspense> :
              page === transferPage ? <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} />}>
                <TransferPresets key={actor + ':' + project.id} />
              </Suspense> :
              page === menuManagement && isAdmin(user) ? <MenuManagement data={data} refresh={refresh} /> :
              page === calendarSettings && isAdmin(user) ? <CalendarSettings actor={actor} /> :
              page === modelSettings && isFounder(user) ? <ModelSettings actor={actor} /> :
              page === turnSettings && isFounder(user) ? <TurnSettings actor={actor} /> :
              page === systemLogs && isAdmin(user) ? <SystemLogs data={data} /> :
              page === operationsManagement && isAdmin(user) ? <Operations actor={actor} /> :
              page === teamToolsPage ? <TeamTools key={user.id} /> :
              page === toolManagement && isAdmin(user) ? <TeamTools key={user.id} management /> :
              page === departmentManagement && isAdmin(user) ? <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} layout="directory" />}>
                <DepartmentManagement />
              </Suspense> :
              isAccountPage(page) && isAdmin(user) ? (
                <Suspense fallback={<ChunkSkeleton label={menuLabel(page)} />}>
                  <AccountManagement key={screen.id} users={page === userManagement} rows={rows} refresh={refresh}
                    visitPermissions={(id) => {
                      const next = destination(project.id, permissionManagement)
                      next.memory.set('permissionMember', { id, role: '', query: '' })
                      enter(next, true)
                    }}
                    visitProject={(id) => jump({ kind: 'project', project: id })} />
                </Suspense>
              ) :
              page !== pages[1] && page !== pages[5] && pages.includes(page) ? (
              <ProjectPages key={screen.id} page={page} show={showDialog} rows={rows} openIssues={openProjectIssues} jump={jump}
                position={screen.memory.get('releasePosition') as ReleasePosition | undefined} />
            ) : (
              <Issues
                key={project.id + ':' + screen.id}
                page={page}
                initial={initial}
                arrival={arrival?.project === project.id ? arrival : undefined}
                create={(value) => {
                  setLink(value)
                  show('新建缺陷')
                }}
              />
            )}
          </main>
          </BrowseMemory.Provider>
        </div>
        {floating && <ChatWindow state={chatWindow} unread={chat.unread}>
          {narrow => renderChat(chatRequest?.project === project.id ? chatRequest : undefined, narrow)}
        </ChatWindow>}
        {current && !modal && <Context.Provider value={detailContext}>
          <Detail key={current.id} issue={current} review={review} close={back} />
        </Context.Provider>}
        <BrowseMemory.Provider value={visit.panelMemory ?? null}>
        {modal === searchPage ? <Finder rows={rows} jump={jump} close={back} /> :
          modal === '新建缺陷' ? (
          <Editor link={link} close={() => show('')} />
        ) : (
          modal && (
            <WorkspaceDialog
              title={modal}
              close={visit.panel ? back : () => show('')}
              switchProject={changeProject}
              messages={messages}
              isUnread={isUnread}
            />
          )
        )}
        </BrowseMemory.Provider>
        {screenshot.editor}
        {alert && NoticeIcon && (
          <div key={alert.id} className="toast" role="status" data-tone={alert.tone}>
            <NoticeIcon size={18} aria-hidden />
            <span>{alert.text}</span>
          </div>
        )}
      </div>
    </PresenceContext.Provider>
    </Context.Provider>
  )
}
