import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  BookOpen, Box, Bug, ChartNoAxesCombined, ChartPie, ChevronRight, ClipboardCheck,
  FolderCog, GitPullRequest, Layers, LayoutDashboard, ListChecks, LockKeyhole,
  Settings, Tags, Timer, UsersRound, Workflow, type LucideIcon,
} from 'lucide-react'
import { canManageProductModels, canWriteIssues, canWriteTests, isAdmin } from '../../../shared/permissions.mjs'
import { storageKey } from '../core/api'
import { baselinePage, libraryPage, pages, pageTitle, responsePage } from '../core/navigation'
import { useApp } from '../core/workspace'
import { modelManagement } from '../features/issues/product-model-management'
import { tagManagement } from '../features/issues/tag-management'
import { libraryScopes } from '../features/issues/library-scope'
import { ViewShortcuts } from '../features/issues/view-controls'

function Branch({ title, icon: Icon, current, children }: {
  title: string; icon: LucideIcon; current?: string; children: ReactNode
}) {
  const { user, project } = useApp()
  const key = storageKey('sibNav.' + user.id + '.' + title)
  const id = useId()
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(key) !== 'closed' } catch { return true }
  })
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!current) return
    setOpen(true)
    const frame = requestAnimationFrame(() =>
      body.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [current, project.id])
  function toggle() {
    setOpen(!open)
    try { localStorage.setItem(key, open ? 'closed' : 'open') } catch { /* Session only. */ }
  }
  return <div className="nav-branch" data-current={!!current}>
    <button className="nav-parent" aria-expanded={open} aria-controls={id} onClick={toggle}>
      <Icon />{title}<ChevronRight className="nav-arrow" />
    </button>
    <div ref={body} id={id} className="nav-children" hidden={!open}>{children}</div>
  </div>
}

export function ProjectNavigation({ section, navigate, settings }: {
  section: string; navigate: (name: string) => void; settings: () => void
}) {
  const { user, project } = useApp()
  const libraries = libraryScopes([project], user)
  const testWrite = canWriteTests(user, project.id)
  const current = (...names: string[]) => names.includes(section) ? section : undefined
  function item(name: string, Icon: LucideIcon, readOnly = false) {
    const label = name === responsePage ? '响应效率报表' : pageTitle(name)
    return <button className={section === name ? 'active' : ''} onClick={() => navigate(name)}
      aria-current={section === name ? 'page' : undefined} aria-description={readOnly ? '只读' : undefined}
      title={readOnly ? label + ' · 只读' : undefined}>
      <Icon />{label}{readOnly && <LockKeyhole className="nav-lock" aria-hidden />}
    </button>
  }
  return <nav className="project-nav" aria-label="项目导航">
    {item(pages[0], LayoutDashboard)}
    <Branch title="缺陷跟踪" icon={Workflow} current={current(pages[1], tagManagement, modelManagement)}>
      {item(pages[1], Bug, !canWriteIssues(user, project.id))}
      {item(tagManagement, Tags, !isAdmin(user))}
      {canManageProductModels(user) && item(modelManagement, Box)}
    </Branch>
    <Branch title="测试验证" icon={ClipboardCheck} current={current(pages[5], libraryPage, baselinePage)}>
      {item(pages[5], ListChecks, !testWrite)}
      {!!libraries.size && item(libraryPage, BookOpen, ![...libraries.values()].some((s) => s.access === 'maintain'))}
      {item(baselinePage, GitPullRequest, !testWrite)}
    </Branch>
    <Branch title="质量分析" icon={ChartNoAxesCombined} current={current(pages[2], pages[3], responsePage)}>
      {item(pages[2], Layers)}
      {item(pages[3], ChartPie)}
      {item(responsePage, Timer)}
    </Branch>
    <Branch title="项目管理" icon={FolderCog} current={current(pages[4])}>
      {item(pages[4], UsersRound, !isAdmin(user))}
      <button onClick={settings}><Settings />{isAdmin(user) ? '项目设置' : '项目信息'}</button>
    </Branch>
    <ViewShortcuts />
  </nav>
}
