import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import {
  AlarmClock, Bug, CalendarClock, ChevronLeft, ChevronRight, CircleCheck, ClipboardCheck,
  FlaskConical, FunnelX, Inbox, ListTodo, Search, ShieldCheck,
} from 'lucide-react'
import { canCollaborate } from '../../../../shared/permissions.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { prioritiesFor } from '../../../../shared/workspace.mjs'
import { myWork, type JumpTarget } from '../../core/navigation'
import { useApp, type Issue } from '../../core/workspace'
import { IconButton, SelectionGroup } from '../../ui/controls'
import { localDay, personalWork, taskPage, type Filters, type Task } from './tasks.mjs'
import './today.css'

const categories = {
  all: { name: '全部待办', icon: ListTodo },
  owned: { name: '负责缺陷', icon: Bug },
  verify: { name: '待我验证', icon: ShieldCheck },
  test: { name: '未测用例', icon: FlaskConical },
  review: { name: '待我评审', icon: ClipboardCheck },
}
const initial: Filters = { category: 'all', project: 0, query: '', risk: 'all', page: 1 }
export type TodayMemory = { filters?: Filters; task?: string; index?: number }

function useLocalDay() {
  const [day, setDay] = useState(() => localDay())
  useEffect(() => {
    let timer: number
    function refresh() {
      window.clearTimeout(timer)
      const now = new Date()
      setDay(localDay(now))
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = window.setTimeout(refresh, next.getTime() - now.getTime())
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return day
}

function Deadline({ task: { days, due, category } }: { task: Task }) {
  if (days == null) return <span className="today-due dim">无期限</span>
  const planned = category === 'test' ? '计划' : ''
  const risk = days < 0 ? '逾期 ' + -days + ' 天' : days === 0 ? '今日到期' : days === 1 ? '明日到期' : ''
  return <time className="today-due" dateTime={due} title={planned + '截止日期：' + due}
    data-risk={days < 0 ? 'overdue' : days === 0 ? 'today' : undefined}>
    {risk ? <><span>{planned}{risk}</span><small>{due}</small></> : (planned && planned + ' ') + due}
  </time>
}

function TaskRow({ task, contact, open, ref }: {
  task: Task; contact?: string; open: (task: Task) => void; ref?: Ref<HTMLButtonElement>
}) {
  const { category, title, code, project, priority, target } = task
  const { name, icon: Icon } = categories[category]
  const priorities = prioritiesFor(target.kind === 'issue' ? project.defectProfile : undefined)
  const detail = target.kind === 'issue'
    ? task.detail + (contact ? ' · ' + (category === 'verify' ? '负责人 ' : '创建人 ') + contact : '')
    : '计划：' + task.detail
  return <button className="today-row" ref={ref} data-kind={category} data-task={task.key} onClick={() => open(task)}>
    <span className="today-kind"><Icon size={16} />{name}</span>
    <strong className="today-title" title={title}>{title}</strong>
    <span className="today-meta">
      <span className="truncate" title={code}>{code}</span>
      <span className="truncate" title={detail}>{detail}</span>
    </span>
    <span className="today-project-name truncate" title={project.name}>{project.name}</span>
    {priority == null ? <span className="today-priority dim">-</span> :
      <span className={'today-priority p' + priority} title={priorities[priority]}>
        P{priority}<span>{priorities[priority]}</span>
      </span>}
    <Deadline task={task} />
    <ChevronRight className="today-open" size={15} />
  </button>
}

export function Today({ rows, jump, memory, active }: {
  rows: Issue[]; jump: (target: JumpTarget) => void; memory?: TodayMemory; active: boolean
}) {
  const { user, projects, directory, project } = useApp()
  const day = useLocalDay()
  const start = useRef<HTMLDivElement>(null)
  const returnRow = useRef<HTMLButtonElement>(null)
  const work = useMemo(() => personalWork(user, projects, rows, day), [user, projects, rows, day])
  const [filters, setFilters] = useState<Filters>(() => {
    const saved = memory?.filters
    if (!saved) return initial
    const project = work.projects.some((p) => p.id === saved.project) ? saved.project : 0
    const { page } = taskPage(work.tasks, { ...saved, project }, memory.task)
    return { ...saved, project, page }
  })
  const options = useMemo(() => projectTree(work.projects), [work.projects])
  const names = useMemo(() => new Map(directory.map((m) => [m.id, m.name])), [directory])
  const scope = work.projects.some((p) => p.id === filters.project) ? filters.project : 0
  const view = useMemo(() => taskPage(work.tasks, { ...filters, project: scope }), [work.tasks, filters, scope])
  const { counts, risks, items, page, pages, total } = view
  const returning = items.find((task) => task.key === memory?.task) ??
    (memory?.index != null ? items[Math.min(memory.index, items.length - 1)] : undefined)
  useLayoutEffect(() => {
    if (!active || !memory?.task) return
    const frame = requestAnimationFrame(() => {
      if (document.querySelector('[role="dialog"]')) return
      returnRow.current?.focus({ preventScroll: true })
      returnRow.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [memory, active])
  const { category, risk, query } = filters
  const filtered = !!(scope || query || category !== 'all' || risk !== 'all')
  function filter(patch: Partial<Filters>) {
    const next = { ...filters, project: scope, page: 1, ...patch }
    if (memory) {
      memory.filters = next
      memory.task = undefined
      memory.index = undefined
    }
    setFilters(next)
    if (!patch.query) start.current?.scrollIntoView({ block: 'start' })
  }
  function open(task: Task) {
    if (memory) {
      memory.filters = { ...filters, project: scope, page }
      memory.task = task.key
      memory.index = items.indexOf(task)
    }
    jump(task.target)
  }
  const pager = pages > 1 && <div className="today-pager">
    <IconButton name="上一页" icon={ChevronLeft} disabled={page === 1} onClick={() => filter({ page: page - 1 })} />
    <span>{page} / {pages}</span>
    <IconButton name="下一页" icon={ChevronRight} disabled={page === pages} onClick={() => filter({ page: page + 1 })} />
  </div>
  return <section className="today" aria-label={myWork}>
    <div className="heading today-head" ref={start}>
      <h1>{myWork}</h1>
      <time dateTime={day}>{new Date(day + 'T12:00:00').toLocaleDateString('zh-CN', {
        month: 'long', day: 'numeric', weekday: 'short',
      })}</time>
      <label className="today-search">
        <Search size={16} />
        <input type="search" aria-label="搜索待办" placeholder="搜索编号、标题或计划" autoComplete="off"
          value={query} onChange={(e) => filter({ query: e.target.value })} />
      </label>
      <select aria-label="筛选待办项目" value={scope} onChange={(e) => filter({ project: +e.target.value })}>
        <option value="0">全部项目</option>
        {options.map(({ project: p, depth }) =>
          <option key={p.id} value={p.id}>
            {depth > 0 && '\u00a0\u00a0'.repeat(Math.min(depth, 6)) + '└ '}
            {p.name}{p.id === project.id ? '（当前）' : ''}
          </option>)}
      </select>
    </div>
    <SelectionGroup className="today-tabs" aria-label="待办类型">
      {(Object.keys(categories) as Filters['category'][]).map((key) => {
        const { name, icon: Icon } = categories[key]
        return <button key={key} data-kind={key} aria-pressed={category === key}
          onClick={() => filter({ category: key })}>
          <Icon size={17} />{name}<b>{counts[key]}</b>
        </button>
      })}
    </SelectionGroup>
    <div className="today-tools">
      <div className="today-risks" role="group" aria-label="截止日期">
        <button data-risk="overdue" aria-pressed={risk === 'overdue'}
          disabled={!risks.overdue && risk !== 'overdue'}
          onClick={() => filter({ risk: risk === 'overdue' ? 'all' : 'overdue' })}>
          <AlarmClock size={15} />已逾期 <b>{risks.overdue}</b>
        </button>
        <button data-risk="today" aria-pressed={risk === 'today'}
          disabled={!risks.today && risk !== 'today'}
          onClick={() => filter({ risk: risk === 'today' ? 'all' : 'today' })}>
          <CalendarClock size={15} />今日到期 <b>{risks.today}</b>
        </button>
      </div>
      <IconButton name="清空筛选" icon={FunnelX} disabled={!filtered} onClick={() => filter(initial)} />
      <span className="today-total" role="status">共 {total} 项</span>
      {pager}
    </div>
    {items.length ? <div className="today-list" role="group" aria-label="待办列表">
      <div className="today-columns" aria-hidden="true">
        <span>类型</span><span>待办事项</span><span>项目</span><span>优先级</span><span>截止日期</span>
      </div>
      {items.map((task) => <TaskRow key={task.key} task={task} open={open}
        ref={task === returning ? returnRow : undefined}
        contact={task.contacts?.map((id) => names.get(id)).filter(Boolean).join('、')} />)}
    </div> : <div className="empty today-empty">
      {work.tasks.length ? <><Inbox />没有符合条件的待办
        <button className="link" onClick={() => filter(initial)}>查看全部待办</button></> :
        <><CircleCheck />{canCollaborate(user) ? '暂无待办' : '当前为只读角色，暂无可处理的待办'}</>}
    </div>}
  </section>
}
