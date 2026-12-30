import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Download, Inbox, Plus } from 'lucide-react'
import { canCreateIssue, canWriteIssues } from '../../../../shared/permissions.mjs'
import { storageKey } from '../../core/api'
import { useBrowse } from '../../core/journey'
import { useApp } from '../../core/workspace'
import { ProjectHeading } from '../../ui/project-heading'
import { dayStart } from './analytics.mjs'
import { byDepartment, hour, responseRows, summarize } from './response.mjs'
import { Charts, Indicators } from './response-charts'
import { drillName, exportDetails, exportSummary, matchesDrill, type Drill } from './response-display'
import { assignments, DepartmentEditor, Filters, periodText, type Assignments, type Criteria } from './response-filters'
import { DepartmentTable, ResponseDetails } from './response-tables'
import './response.css'

function loadSettings(key: string) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}')
    return { departments: assignments(value.departments),
      target: Number.isFinite(value.target) && value.target > 0 ? value.target as number : 4 * hour }
  } catch {
    return { departments: {}, target: 4 * hour }
  }
}

export default function ResponseReport({ create, children }: { create: () => void; children: ReactNode }) {
  const { user, project, issues, directory, toast } = useApp()
  const key = storageKey('sib.response.' + user.id + '.' + project.id)
  const finish = project.workflow === 'kanban' ? '发布' : '关闭'
  const [{ departments, target }, settings] = useState(() => loadSettings(key))
  const [editing, edit] = useState(false)
  const [criteria, filter] = useBrowse<Criteria>('criteria', {})
  const [drill, show] = useBrowse<Drill | undefined>('drill', undefined)
  const [page, turn] = useBrowse('detailPage', 1)
  const [tick, refresh] = useState(0)
  useEffect(() => {
    const step = () => refresh((n) => n + 1)
    const timer = window.setInterval(step, 30000)
    window.addEventListener('focus', step)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', step)
    }
  }, [])
  const now = useMemo(() => Date.now(), [tick, issues])
  const all = useMemo(() => responseRows(issues, departments, now), [issues, departments, now])
  const names = useMemo(() => [...new Set(all.map((row) => row.department))].sort((a, b) =>
    !a ? 1 : !b ? -1 : a.localeCompare(b, 'zh-CN')), [all])
  const rows = useMemo(() => {
    const { days, department, priority, from, to } = criteria
    const start = from ? new Date(from + 'T00:00:00').getTime() : days ? dayStart(now, 1 - days) : -Infinity
    const end = to ? dayStart(new Date(to + 'T00:00:00').getTime(), 1) : Infinity
    return all.filter((row) => row.issue.created >= start && row.issue.created < end &&
      (department === undefined || department === row.department) &&
      (priority === undefined || priority === row.issue.priority))
  }, [all, criteria, now])
  const stats = useMemo(() => summarize(rows, target), [rows, target])
  const groups = useMemo(() => byDepartment(rows, target).sort((a, b) => b.total - a.total), [rows, target])
  const details = useMemo(() => drill ? rows.filter((r) => matchesDrill(r, drill, target))
    .sort((a, b) => (b.wait ?? b.response ?? -1) - (a.wait ?? a.response ?? -1)) : [], [rows, drill, target])
  const label = drill ? '导出明细' : '导出统计'
  function download() {
    const name = [project.name, drill ? '响应明细' : '部门响应效率', periodText(criteria),
      criteria.priority !== undefined && 'P' + criteria.priority].filter(Boolean).join('-')
    if (drill) exportDetails(name, details, target, finish, directory)
    else exportSummary(name, groups, stats, target, finish)
    toast('已导出 ' + (drill ? details.length + ' 条缺陷明细' : groups.length + ' 个部门的响应统计'))
  }
  function explore(next?: Drill) {
    turn(1)
    show(next)
    document.querySelector('main')?.scrollTo(0, 0)
  }
  function update(next: Criteria) {
    filter(next)
    explore()
  }
  function save(next: { departments: Assignments; target: number }) {
    settings(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      toast('本机无法保存设置，已临时应用')
    }
  }
  return <>
    <div className="heading">
      <ProjectHeading label="缺陷管理" />
      <div className="grow" />
      <button className="btn export" aria-label={label} title={label + '为 CSV'}
        disabled={!(drill ? details : rows).length} onClick={download}>
        <Download size={16} /><span>{label}</span>
      </button>
      {canCreateIssue(user, project) ? <button className="btn primary" onClick={create}>
        <Plus size={18} />新建缺陷
      </button> : !canWriteIssues(user, project.id) && <span className="access-level">只读</span>}
    </div>
    {children}
    <div className="re-report">
      <Filters value={criteria} update={update} names={names} target={target} finish={finish}
        setTarget={(v) => { save({ departments, target: v }); turn(1) }} edit={() => edit(true)} />
      {!rows.length ? <div className="empty">
        <Inbox />{all.length ? '当前筛选条件下没有缺陷' : '暂时没有可统计的缺陷'}
        {!!all.length && <button className="link" onClick={() => update({})}>清除筛选</button>}
      </div> : drill ? <ResponseDetails rows={details} title={drillName(drill, finish)} page={page} turn={turn}
        back={() => explore()} finish={finish} target={target} /> : <>
        <Indicators stats={stats} finish={finish} explore={explore} />
        {!!stats.unknown && <button className="link" onClick={() => explore({ subset: 'unknown' })}>
          {stats.unknown} 条缺陷缺少首次响应记录，未纳入响应考核
        </button>}
        <Charts stats={stats} groups={groups} target={target} explore={explore} />
        <DepartmentTable groups={groups} finish={finish} explore={explore} />
      </>}
    </div>
    {editing && <DepartmentEditor value={departments} close={() => edit(false)} save={(map) => {
      save({ departments: map, target })
      edit(false)
      update({ ...criteria, department: undefined })
    }} />}
  </>
}
