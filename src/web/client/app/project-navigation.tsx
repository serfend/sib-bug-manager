import { useId, useState, type ReactNode } from 'react'
import {
  Bookmark, BookOpen, BriefcaseBusiness, Bug, ChartNoAxesCombined, ChartPie, ChevronRight,
  ClipboardCheck, Database, FolderCog, GitPullRequest, Layers, LayoutDashboard, ListChecks,
  ListTodo, LockKeyhole, Settings, Timer, UserRoundCog, UsersRound, Workflow, type LucideIcon,
} from 'lucide-react'
import { canWriteIssues, canWriteTests, isAdmin } from '../../../shared/permissions.mjs'
import {
  baselinePage, businessManagement, businessSettings, isSystemPage, libraryPage, myWork,
  pages, pageTitle, responsePage, systemManagement, userManagement,
} from '../core/navigation'
import { useApp } from '../core/workspace'
import { libraryScopes } from '../features/issues/library-scope'
import { useViewShortcuts } from '../features/issues/view-controls'
import { systemItems } from '../features/system/menu'

type Entry = {
  name: string
  icon: LucideIcon
  items?: Entry[]
  readOnly?: boolean
  dialog?: boolean
}

export function SidebarNavigation({ section, navigate, showDialog, pin, children }: {
  section: string; navigate: (name: string) => void; showDialog: (name: string) => void
  pin: ReactNode; children: ReactNode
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
      ...(admin ? [{ name: userManagement, icon: UserRoundCog }] : []),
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

  function toggle(name: string) {
    setExpanded((open) => open.includes(name) ? open.filter((key) => key !== name) : [...open, name])
  }
  function link({ name, icon: Icon, readOnly, items, dialog }: Entry) {
    const label = name === responsePage ? '响应效率报表' :
      name === '项目设置' && !admin ? '项目信息' : pageTitle(name)
    const current = section === name
    return <div className={'work-nav' + (current ? ' is-current' : '')} key={name}>
      <button className={current ? 'active' : ''} aria-current={current ? 'page' : undefined}
        aria-description={readOnly ? '只读' : undefined}
        title={readOnly ? label + ' · 只读' : undefined}
        onClick={() => items ? toggle(name) : dialog ? showDialog(name) : navigate(name)}>
        <Icon />{label}{readOnly && <LockKeyhole className="nav-lock" aria-hidden />}
        {items && <ChevronRight className="nav-arrow" />}
      </button>
      {name === myWork && pin}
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
          <ChevronRight className="nav-arrow" />
        </button>
      </div>
      <div className="nav-children" id={id + '-list'} hidden={!open} inert={!open}>{content}</div>
    </div>
  }
  function render(entry: Entry) {
    return entry.items ? branch(entry.name, entry.icon, entry.items.map((item) => link(item)), entry.items) : link(entry)
  }
  return <div className="sidebar-menus">
    <nav className="work-area" aria-label="个人工作区">
      {workspace.map(render)}
    </nav>
    {children}
    <nav className="project-nav" aria-label="项目导航">
      {projectItems.map(render)}
      {shortcuts && branch('快捷访问', Bookmark, shortcuts)}
    </nav>
  </div>
}
