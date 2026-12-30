import { useId, useState, type ReactNode } from 'react'
import {
  Bookmark, BookOpen, BriefcaseBusiness, Bug, ChartNoAxesCombined, ChartPie, ChevronRight,
  ClipboardCheck, Database, FolderCog, GitPullRequest, Layers, LayoutDashboard, ListChecks,
  ListTodo, LockKeyhole, Settings, ShieldCheck, Star, Timer, UserRoundCog, UsersRound, Workflow, type LucideIcon,
} from 'lucide-react'
import { canWriteIssues, canWriteTests, isAdmin } from '../../../shared/permissions.mjs'
import {
  baselinePage, businessManagement, businessSettings, isSystemPage, libraryPage, myWork,
  pages, pageTitle, permissionManagement, responsePage, systemManagement, userManagement,
} from '../core/navigation'
import { useApp } from '../core/workspace'
import { libraryScopes } from '../features/issues/library-scope'
import { useViewShortcuts } from '../features/issues/view-controls'
import { systemItems } from '../features/system/menu'
import { IconButton } from '../ui/controls'

type Entry = {
  name: string
  icon: LucideIcon
  items?: Entry[]
  readOnly?: boolean
  dialog?: boolean
}

export function SidebarNavigation({ section, navigate, showDialog, favorites, toggleFavorite, pin, children }: {
  section: string; navigate: (name: string) => void; showDialog: (name: string) => void
  favorites: string[]; toggleFavorite: (name: string) => void; pin: ReactNode; children: ReactNode
}) {
  const { user, project } = useApp()
  const libraries = libraryScopes([project], user)
  const testWrite = canWriteTests(user, project.id)
  const admin = isAdmin(user)
  const shortcuts = useViewShortcuts()
  const prefix = useId()
  const [expanded, setExpanded] = useState<string[]>([])
  const workspace: Entry[] = [
    { name: myWork, icon: ListTodo },
    { name: businessManagement, icon: BriefcaseBusiness, items: [
      ...(admin ? [
        { name: userManagement, icon: UserRoundCog },
        { name: permissionManagement, icon: ShieldCheck },
      ] : []),
      { name: businessSettings, icon: Database },
    ] },
  ]
  if (admin) workspace.push({ name: systemManagement, icon: Settings,
    items: systemItems.map(([name, icon]) => ({ name, icon, dialog: !isSystemPage(name) })) })
  const projectItems: Entry[] = [
    { name: pages[0], icon: LayoutDashboard },
    { name: '缺陷跟踪', icon: Workflow, items: [
      { name: pages[1], icon: Bug, readOnly: !canWriteIssues(user, project.id) },
    ] },
    { name: '测试验证', icon: ClipboardCheck, items: [
      { name: pages[5], icon: ListChecks, readOnly: !testWrite },
      ...(libraries.size ? [{ name: libraryPage, icon: BookOpen,
        readOnly: ![...libraries.values()].some((s) => s.access === 'maintain') }] : []),
      { name: baselinePage, icon: GitPullRequest, readOnly: !testWrite },
    ] },
    { name: '质量分析', icon: ChartNoAxesCombined, items: [
      { name: pages[2], icon: Layers },
      { name: pages[3], icon: ChartPie },
      { name: responsePage, icon: Timer },
    ] },
    { name: '项目管理', icon: FolderCog, items: [
      { name: pages[4], icon: UsersRound, readOnly: !admin },
      { name: '项目设置', icon: Settings, dialog: true },
    ] },
  ]

  // A favorite references a live menu, never a cached project, label or permission.
  const available = new Map([...workspace, ...projectItems]
    .flatMap((entry) => [entry, ...(entry.items ?? [])]).map((entry) => [entry.name, entry]))
  const saved = favorites.flatMap((name) => available.get(name) ?? [])
  function toggle(name: string) {
    setExpanded((open) => open.includes(name) ? open.filter((key) => key !== name) : [...open, name])
  }
  function reveal(name: string) {
    if (!expanded.includes(name)) toggle(name)
    requestAnimationFrame(() => {
      const target = document.getElementById(prefix + name)
      target?.querySelector('button')?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'nearest' })
    })
  }
  function star(name: string, label: string, shortcut = false) {
    const selected = favorites.includes(name)
    const action = shortcut ? '从收藏移除' : selected ? '取消收藏' : '收藏'
    return <IconButton icon={Star} className="icon-btn menu-star" name={action + label}
      aria-pressed={selected} onClick={(event) => {
        if (shortcut) {
          const row = event.currentTarget.parentElement!
          const next = row.nextElementSibling ?? row.previousElementSibling ?? row.closest('.nav-branch')?.nextElementSibling
          next?.querySelector('button')?.focus({ preventScroll: true })
        }
        if (selected && saved.length === 1 && expanded.includes('收藏')) toggle('收藏')
        toggleFavorite(name)
      }} />
  }
  function link({ name, icon: Icon, readOnly, items, dialog }: Entry, shortcut = false) {
    const label = name === responsePage ? '响应效率报表' :
      name === '项目设置' && !admin ? '项目信息' : pageTitle(name)
    const current = section === name
    return <div className={'work-nav' + (current ? ' is-current' : '')} key={name}>
      <button className={current ? 'active' : ''} aria-current={current ? 'page' : undefined}
        aria-label={shortcut ? '打开收藏 ' + label : undefined} aria-description={readOnly ? '只读' : undefined}
        title={readOnly ? label + ' · 只读' : undefined}
        onClick={() => items ? reveal(name) : dialog ? showDialog(name) : navigate(name)}>
        <Icon />{label}{readOnly && <LockKeyhole className="nav-lock" aria-hidden />}
        {items && <ChevronRight className="nav-arrow" />}
      </button>
      {!shortcut && name === myWork && pin}
      {star(name, label, shortcut)}
    </div>
  }
  function branch(name: string, Icon: LucideIcon, content: ReactNode, items?: Entry[]) {
    const open = expanded.includes(name)
    const id = prefix + name
    const current = items?.some((entry) => entry.name === section)
    return <div key={name} className="nav-branch" id={id} data-current={!!current}>
      <div className="work-nav">
        <button className="nav-parent" aria-expanded={open} aria-controls={id + '-list'} onClick={() => toggle(name)}>
          <Icon />{name}
          {name === '收藏' && <small aria-hidden>{saved.length}</small>}
          <ChevronRight className="nav-arrow" />
        </button>
        {items && star(name, name)}
      </div>
      <div className="nav-children" id={id + '-list'} hidden={!open} inert={!open}>{content}</div>
    </div>
  }
  function render(entry: Entry) {
    return entry.items ? branch(entry.name, entry.icon, entry.items.map((item) => link(item)), entry.items) : link(entry)
  }
  return <div className="sidebar-menus">
    <nav className="work-area" aria-label="个人工作区">
      {!!saved.length && branch('收藏', Star, saved.map((item) => link(item, true)))}
      {workspace.map(render)}
    </nav>
    {children}
    <nav className="project-nav" aria-label="项目导航">
      {projectItems.map(render)}
      {shortcuts && branch('快捷访问', Bookmark, shortcuts)}
    </nav>
  </div>
}
