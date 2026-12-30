import { useEffect, useId, useState, type ReactNode } from 'react'
import { Ban, Bookmark, ChevronRight, LockKeyhole, Star, type LucideIcon } from 'lucide-react'
import { adminMenus, menuGroups, menuTitle } from '../../../shared/menu-catalog.mjs'
import type { MenuEntry } from '../../../shared/workspace-types'
import { canChange, canWriteBaselines, canWriteIssues, canWriteTests, isAdmin, isFounder, issueScope } from '../../../shared/permissions.mjs'
import {
  baselinePage, calendarSettings, chatPage, libraryPage, momentsPage, myWork, pages, projectManagement, reviewPage,
  businessManagement, knowledgePage, modelSettings, sourcePages, systemConfig, systemManagement, transferPage, turnSettings,
} from '../core/navigation'
import { useApp } from '../core/workspace'
import { libraryScopes } from '../features/issues/library-scope'
import { useViewShortcuts } from '../features/issues/view-controls'
import { menuIcon, openMenuLink } from '../features/system/menu'
import { IconButton } from '../ui/controls'

type Entry = MenuEntry & {
  items?: Entry[]
  readOnly?: boolean
}

function flatten(entries: Entry[]): Entry[] {
  return entries.flatMap(entry => [entry, ...flatten(entry.items ?? [])])
}

export function SidebarNavigation({ section, navigate, showDialog, favorites, toggleFavorite, pin, children, unread, momentUnread, catalog }: {
  catalog: Map<string, MenuEntry>
  momentUnread: number
  unread: number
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
  useEffect(() => {
    if (section === calendarSettings || section === modelSettings || section === turnSettings) {
      setExpanded(open => [...new Set([...open, systemManagement, systemConfig])])
    }
    if (section === knowledgePage) setExpanded(open => [...new Set([...open, businessManagement])])
    if (Object.values(sourcePages).includes(section)) {
      setExpanded(open => [...new Set([...open, '缺陷跟踪', '缺陷来源'])])
    }
  }, [section])
  const menus = [...catalog.values()]
  const sourcesLocked = !canChange(user, 'defectSource', project.id)
  const readOnly: Record<string, boolean> = {
    [sourcePages.design]: sourcesLocked, [sourcePages.complaint]: sourcesLocked,
    [pages[1]]: !canWriteIssues(user, project.id), [pages[4]]: !admin,
    [transferPage]: issueScope(user, 'assign', project.id) === 'none',
    [pages[5]]: !testWrite, [reviewPage]: !testWrite, [baselinePage]: !canWriteBaselines(user, project.id),
    [libraryPage]: ![...libraries.values()].some(s => s.access === 'maintain'),
  }
  function entries(parent: string): Entry[] {
    return menus.flatMap(item => {
      const { key } = item
      if (item.parent !== parent || item.hidden || (!admin && adminMenus.includes(key)) ||
        ((key === projectManagement || key === modelSettings || key === turnSettings) && !isFounder(user)) || (key === libraryPage && !libraries.size)) return []
      const items = Object.hasOwn(menuGroups, key) ? entries(key) : undefined
      if (items && !items.length) return []
      return [{ ...item, items, readOnly: readOnly[key] }]
    })
  }
  const workspace = entries('个人工作区')
  const projectItems = entries('项目导航')

  // A favorite references a live menu, never a cached project, label or permission.
  const available = new Map(flatten([...workspace, ...projectItems]).map(entry => [entry.key, entry]))
  const saved = favorites.flatMap((name) => available.get(name) ?? [])
  function toggle(name: string) {
    setExpanded((open) => open.includes(name) ? open.filter((key) => key !== name) : [...open, name])
  }
  function reveal(name: string) {
    const parents = [name]
    let parent = available.get(name)?.parent
    while (parent && available.has(parent)) {
      parents.push(parent)
      parent = available.get(parent)?.parent
    }
    setExpanded(open => [...new Set([...open, ...parents])])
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
  function link(entry: Entry, shortcut = false) {
    const { key: name, readOnly, items, url, disabled } = entry
    const Icon = menuIcon(entry)
    const dialog = ['项目设置', '系统邮箱', '系统更新'].includes(name)
    const label = name === '项目设置' && !admin && !entry.label ? '项目信息' : menuTitle(entry)
    const current = section === name
    return <div className={'work-nav' + (current ? ' is-current' : '')} key={name}>
      <button className={current ? 'active' : ''} aria-current={current ? 'page' : undefined}
        disabled={disabled} aria-label={shortcut ? '打开收藏 ' + label : undefined}
        aria-description={disabled ? '已禁用' : readOnly ? '只读' : undefined}
        title={disabled ? label + ' · 已禁用' : readOnly ? label + ' · 只读' :
          url ?? entry.label ?? (entry.parent === '缺陷来源' ? label : undefined)}
        onClick={() => url ? openMenuLink(url) : items ? reveal(name) : dialog ? showDialog(name) : navigate(name)}>
        <Icon /><span className="truncate">{label}</span>
        {disabled ? <Ban className="nav-lock" aria-hidden /> : readOnly && <LockKeyhole className="nav-lock" aria-hidden />}
        {!disabled && name === momentsPage && momentUnread > 0 && <span className="moment-badge" aria-hidden
          title={momentUnread + ' 条未读互动'}>{momentUnread > 99 ? '99+' : momentUnread}</span>}
        {!disabled && name === chatPage && unread > 0 && <span className="chat-badge" aria-hidden>{unread > 99 ? '99+' : unread}</span>}
        {items && !disabled && <ChevronRight className="nav-arrow" />}
      </button>
      {!disabled && !shortcut && name === myWork && pin}
      {!url && (!disabled || favorites.includes(name)) && star(name, label, shortcut)}
    </div>
  }
  function branch(name: string, Icon: LucideIcon, content: ReactNode, items?: Entry[], label = name) {
    const disabled = catalog.get(name)?.disabled
    const open = !disabled && expanded.includes(name)
    const id = prefix + name
    const current = items && flatten(items).some(entry => entry.key === section)
    return <div key={name} className="nav-branch" id={id} data-current={!!current}>
      <div className="work-nav">
        <button className="nav-parent" disabled={disabled} title={disabled ? label + ' · 已禁用' : undefined}
          aria-expanded={open} aria-controls={id + '-list'} onClick={() => toggle(name)}>
          <Icon /><span className="truncate" title={label}>{label}</span>
          {name === '收藏' && <small aria-hidden>{saved.length}</small>}
          {disabled ? <Ban className="nav-arrow" aria-hidden /> : <ChevronRight className="nav-arrow" />}
        </button>
        {items && (!disabled || favorites.includes(name)) && star(name, label)}
      </div>
      <div className="nav-children" id={id + '-list'} hidden={!open} inert={!open}>{content}</div>
    </div>
  }
  function render(entry: Entry): ReactNode {
    return entry.items ? branch(entry.key, menuIcon(entry), entry.items.map(render), entry.items, menuTitle(entry)) : link(entry)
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
