import { useMemo, useState } from 'react'
import { ArrowUpRight, Bug, ChartPie, CircleCheck, ClipboardCheck, History, Layers,
  ListChecks, MessagesSquare, ShieldCheck, Star, UsersRound } from 'lucide-react'
import { menuTitle } from '../../../../shared/menu-catalog.mjs'
import type { MenuEntry } from '../../../../shared/workspace-types'
import { storageKey } from '../../core/api'
import { chatPage, pages, type JumpTarget } from '../../core/navigation'
import { useApp, type Issue } from '../../core/workspace'
import { localDay, personalWork, type Task } from '../today/tasks.mjs'
import type { Branch, QuickAccess } from './hierarchy'

export type Explorer = {
  recent: number[]
  menus: Map<string, MenuEntry>
  jump: (target: JumpTarget) => void
}

function readPins(key: string) {
  try {
    const ids = JSON.parse(localStorage.getItem(key) ?? '[]')
    return new Set<number>(Array.isArray(ids) ? ids.filter(Number.isSafeInteger) : [])
  } catch {
    return new Set<number>()
  }
}

export function useArchitecture(enabled: boolean, rows: Issue[]) {
  const { user, projects, toast } = useApp()
  const key = storageKey('sibPinnedProjects.' + user.id)
  const [pins, setPins] = useState(() => enabled ? readPins(key) : new Set<number>())
  const day = localDay()
  const tasks = useMemo(() => {
    const result = new Map<number, Task[]>()
    if (enabled) for (const task of personalWork(user, projects, rows, day).tasks) {
      const id = task.project.id
      const list = result.get(id) ?? []
      list.push(task)
      result.set(id, list)
    }
    return result
  }, [enabled, user, projects, rows, day])
  function togglePin(id: number) {
    const next = readPins(key)
    if (!next.delete(id)) next.add(id)
    try {
      localStorage.setItem(key, JSON.stringify([...next]))
      setPins(next)
    } catch {
      toast('无法在本机保存常用项目')
    }
  }
  return { pins, togglePin, tasks }
}

export function ProjectShortcuts({ quick, byId, recent }: {
  quick: QuickAccess; byId: Map<number, Branch>; recent: number[]
}) {
  // Store IDs only and resolve names on every render, including after an access change.
  const pinned = [...quick.pins].filter(id => byId.has(id))
  const last = recent.filter(id => !quick.pins.has(id) && byId.has(id))
  function link(id: number) {
    const { project, tone } = byId.get(id)!
    return <button key={id} title={project.name} data-tone={tone} onClick={() => quick.visit(id)}>
      <span className="truncate">{project.name}</span><ArrowUpRight size={13} />
    </button>
  }
  if (!pinned.length && !last.length) return null
  return <div className="pa-shortcuts" role="group" aria-label="项目快捷访问">
    {!!pinned.length && <><span><Star size={14} />常用项目</span>{pinned.map(link)}</>}
    {!!last.length && <><span><History size={15} />最近访问</span>{last.map(link)}</>}
  </div>
}

const modules = [
  [pages[1], Bug], [pages[5], ListChecks], [pages[2], Layers],
  [pages[3], ChartPie], [pages[4], UsersRound], [chatPage, MessagesSquare],
] as const

export function ModuleLinks({ selected, visit, menus }: {
  selected: Branch; visit: QuickAccess['visit']; menus: Explorer['menus']
}) {
  const { project } = selected
  return <div className="pa-modules" role="group" aria-label="快捷跳转">
    {modules.map(([page, Icon]) => {
      const item = menus.get(page)
      if (!item || item.hidden) return null
      const label = menuTitle(item)
      return <button key={page} disabled={item.disabled} title={item.disabled ? label + ' · 已禁用' : label}
        aria-label={project.name + ' · ' + label}
        onClick={() => visit(project.id, page)}>
        <Icon size={16} /><span className="truncate">{label}</span>
      </button>
    })}
  </div>
}

const taskIcons = { owned: Bug, verify: ShieldCheck, test: ListChecks, review: ClipboardCheck }
export function ProjectTasks({ tasks, jump }: { tasks: Task[]; jump: Explorer['jump'] }) {
  if (!tasks.length) return <div className="pm-blank"><CircleCheck size={24} />暂无个人待办</div>
  return tasks.map(task => {
    const Icon = taskIcons[task.category]
    return <button className="pa-task" key={task.key} title={task.title} onClick={() => jump(task.target)}>
      <Icon size={16} />
      <span className="grow">
        <strong className="truncate">{task.title}</strong>
        <small className="truncate">{task.code} · {task.detail}</small>
      </span>
      {task.days != null && <small data-urgent={task.days <= 0}>
        {task.days < 0 ? '逾期 ' + -task.days + ' 天' : task.days === 0 ? '今天' : task.due.slice(5)}
      </small>}
      <ArrowUpRight size={14} />
    </button>
  })
}
