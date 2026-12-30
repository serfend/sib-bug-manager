import { useMemo } from 'react'
import { ArrowDownWideNarrow, ChevronRight, FolderKanban } from 'lucide-react'
import { acceptanceState, statesFor } from '../../../../shared/workspace.mjs'
import { useBrowse } from '../../core/journey'
import { useApp, type Issue, type Project } from '../../core/workspace'
import { workflowNames } from '../../ui/workflow-field'
import { percent } from '../analytics/response-display'
import './subprojects.css'

export type SubprojectProps = { rows: Issue[]; openIssues: (project: number, state?: number) => void }

function summarize(projects: Project[], parent: number, rows: Issue[]) {
  const children = projects.filter(p => p.parentId === parent).map(project => ({
    project, total: 0, open: 0,
    states: statesFor(project.workflow).map((label, state) => ({ label, state, count: 0 })),
  }))
  if (!children.length) return children
  const byId = new Map(children.map(child => [child.project.id, child]))
  for (const issue of rows) {
    const child = byId.get(issue.project)
    if (!child || issue.duplicateOf || !child.states[issue.state]) continue
    child.total++
    if (issue.state !== acceptanceState) child.open++
    child.states[issue.state].count++
  }
  return children
}

function SubprojectRow({ child, openIssues }: {
  child: ReturnType<typeof summarize>[number]
  openIssues: SubprojectProps['openIssues']
}) {
  const { project, open, total, states } = child
  const kanban = project.workflow === 'kanban'
  const rate = percent(total ? (total - open) / total : null)
  // Keep the accepted portion at the same end of every bar without renumbering workflow states.
  const visible = states.filter(s => s.count && s.state !== acceptanceState)
  if (states[acceptanceState].count) visible.push(states[acceptanceState])
  let offset = 0
  return <div className="subproject-row" role="group" aria-label={project.name}>
    <button className="flat-row subproject-link" onClick={() => openIssues(project.id)}>
      <span className="subproject-name">
        <span className="subproject-icon"><FolderKanban size={18} /></span>
        <span className="grow">
          <strong title={project.name}>{project.name}</strong>
          <small>{workflowNames[project.workflow ?? 'legacy']} · <span>共 {total} 条</span></small>
        </span>
      </span>
      <span className="subproject-summary">
        <span>{kanban ? '未发布' : '未关闭'} <b>{open}</b></span>
        <small>{kanban ? '发布率' : '关闭率'} {rate}</small>
      </span>
      <ChevronRight size={16} />
    </button>
    <div className="subproject-states">
      {!total && <small>暂无缺陷</small>}
      {visible.map(({ label, state, count }) => {
        const left = offset / total * 100
        offset += count
        const tone = label === '挂起' ? 7 : label === '已拒绝' ? 6 : state
        return <button key={state} className={'subproject-state s' + tone}
          title={project.name + ' · ' + label + ' ' + count + ' 条'}
          onClick={() => openIssues(project.id, state)}>
          <i aria-hidden style={{ left: left + '%', width: count / total * 100 + '%' }} />
          {label} <b>{count}</b>
        </button>
      })}
    </div>
  </div>
}

export function Subprojects({ rows, openIssues }: SubprojectProps) {
  const { project, projects } = useApp()
  const [prioritize, setPrioritize] = useBrowse('subprojectOpenFirst', false)
  const children = useMemo(() => {
    const result = summarize(projects, project.id, rows)
    return prioritize ? result.sort((a, b) => b.open - a.open) : result
  }, [projects, project.id, rows, prioritize])
  if (!children.length) return null
  return <section className="subprojects" aria-label="直属子项目">
    <div className="subproject-head">
      <h3>直属子项目 · {children.length}</h3>
      {children.length > 1 && <button aria-pressed={prioritize} onClick={() => setPrioritize(!prioritize)}>
        <ArrowDownWideNarrow size={15} />未完成优先
      </button>}
    </div>
    {children.map(child => <SubprojectRow key={child.project.id} child={child} openIssues={openIssues} />)}
  </section>
}
