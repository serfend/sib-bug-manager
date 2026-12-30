import { lazy, Suspense } from 'react'
import { ChevronRight, FolderKanban, FolderPlus, Plus, Settings2, UserPlus } from 'lucide-react'
import { issueKey } from '../../../shared/workspace.mjs'
import { canCreateIssue, isAdmin } from '../../../shared/permissions.mjs'
import type { ReleaseNavigation } from '../features/release/quality-check'
import { useApp, type Issue } from '../core/workspace'
import { pages, pageTitle } from '../core/navigation'
import { MemberAccess } from '../features/accounts/members'
import { Metrics } from '../features/analytics/metrics'
import { Priority, Status } from '../ui/issue-fields'
import { IssueOwners } from '../ui/people'
import { ProjectHeading } from '../ui/project-heading'
import { WorkflowRules } from '../ui/workflow-field'

type SubprojectProps = { rows: Issue[]; switchProject: (id: number) => void }

const Reports = lazy(() => import('../features/analytics/reports').catch(() => ({
  default: () => <div role="alert" className="empty">
    分析页面加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

function Subprojects({ rows, switchProject }: SubprojectProps) {
  const { projects, project } = useApp()
  const children = projects.filter((p) => p.parentId === project.id)
  if (!children.length) return null
  const counts = new Map(children.map((p) => [p.id, { open: 0, total: 0 }]))
  for (const issue of rows) {
    const count = counts.get(issue.project)
    if (!count || issue.duplicateOf) continue
    count.total++
    if (issue.state !== 3) count.open++
  }
  return (
    <>
      <h3>直属子项目 · {children.length}</h3>
      {children.map((p) => {
        const { open, total } = counts.get(p.id)!
        return (
          <button key={p.id} className="flat-row" onClick={() => switchProject(p.id)}>
            <FolderKanban size={17} />
            <strong className="truncate grow" title={p.name}>{p.name}</strong>
            <span className="subproject-counts">
              <span>{p.workflow === 'kanban' ? '未发布' : '未关闭'} {open}</span>
              <span>共 {total} 条</span>
            </span>
            <ChevronRight size={16} />
          </button>
        )
      })}
    </>
  )
}

export function ProjectPages({ page, show, rows, switchProject, jump, position }: SubprojectProps & ReleaseNavigation & {
  page: string
  show: (name: string) => void
}) {
  const { project, issues, user, go, open } = useApp()
  const active = issues.filter((i) => !i.duplicateOf && i.state !== 3)
  const top = project.defectProfile === 'gsx' ? '最高' : '紧急'
  return (
    <section className="secondary">
      <div className="heading">
        {page === '项目概览' ? <ProjectHeading label="项目总览" /> : <h1>{pageTitle(page)}</h1>}
        <div className="grow" />
        {page === pages[2] && (
          <button className="btn primary" aria-haspopup="dialog" onClick={() => show('版本管理')}>
            <Settings2 size={16} />版本管理
          </button>
        )}
        {page === '项目概览' && isAdmin(user) && (
          <button className="btn primary" onClick={() => show('新建子项目')}>
            <FolderPlus size={16} />
            新建子项目
          </button>
        )}
        {page === '团队成员' && isAdmin(user) && (
          <button className="btn primary" onClick={() => show('邀请成员')}>
            <UserPlus size={16} />
            邀请成员
          </button>
        )}
      </div>
      {page === '项目概览' && (
        <>
          <details className="flow-guide">
            <summary>项目工作流</summary>
            <WorkflowRules value={project.workflow ?? 'legacy'} />
          </details>
          <Metrics
            issues={issues}
            history
            choose={(v) => go('缺陷管理', v === -1 ? {} : { state: v })}
          />
          <Subprojects rows={rows} switchProject={switchProject} />
          <div className="overview-links">
            {!issues.length && canCreateIssue(user, project) &&
              <button className="link" onClick={() => show('新建缺陷')}><Plus size={14} />新建缺陷</button>}
            <button className="link" onClick={() => go(pages[5])}>测试计划 · {project.testPlans?.length ?? 0}</button>
            <button className="link" onClick={() => go(pages[2])}>查看版本风险<ChevronRight size={14} /></button>
            {!issues.length && isAdmin(user) && <button className="link" onClick={() => show('邀请成员')}>邀请成员</button>}
          </div>
          {project.testPlans?.filter((plan) => plan.details?.state !== '已完成').slice(0, 3).map((plan) =>
            <button key={plan.id} className="flat-row" onClick={() => jump({ kind: 'plan', project: project.id, plan: plan.id })}>
              <strong className="truncate grow">{plan.name}</strong>
              <span>已测 {plan.cases.filter((c) => c.result).length} / {plan.cases.length}</span>
              <ChevronRight size={16} />
            </button>)}
          <h3>{top}与高优先级 · {project.workflow === 'kanban' ? '未发布' : '未关闭'}</h3>
          {!active.some((i) => i.priority <= 1) && <div className="empty">暂无{top}或高优先级缺陷</div>}
          {active
            .filter((i) => i.priority <= 1)
            .sort((a, b) => a.priority - b.priority || b.updated - a.updated)
            .map((i) => (
              <button key={i.id} className="flat-row overview-issue" onClick={() => open(i.id)}>
                <span className="dim">{issueKey(i.id)}</span>
                <Priority value={i.priority} />
                <strong className="truncate grow" title={i.title}>{i.title}</strong>
                <Status value={i.state} />
                <IssueOwners issue={i} />
                <ChevronRight size={16} />
              </button>
            ))}
        </>
      )}
      {(page === '版本管理' || page === '统计分析') &&
        <Suspense fallback={<div role="status" className="empty">正在加载分析数据…</div>}>
          <Reports release={page === '版本管理'} jump={jump} position={position} />
        </Suspense>}
      {page === '团队成员' && <MemberAccess rows={rows} />}
    </section>
  )
}
