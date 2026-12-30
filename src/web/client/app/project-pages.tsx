import { lazy, Suspense } from 'react'
import { ChevronRight, FolderPlus, Plus, Settings2, UserPlus } from 'lucide-react'
import { acceptanceState, issueKey } from '../../../shared/workspace.mjs'
import { canCreateIssue, isAdmin } from '../../../shared/permissions.mjs'
import type { ReleaseNavigation } from '../features/release/quality-check'
import { useApp } from '../core/workspace'
import { pages, pageTitle } from '../core/navigation'
import { MemberAccess } from '../features/accounts/members'
import { Metrics } from '../features/analytics/metrics'
import { Subprojects, type SubprojectProps } from '../features/projects/subprojects'
import { ChunkSkeleton } from '../ui/chunk-skeleton'
import { Priority, Status } from '../ui/issue-fields'
import { IssueOwners } from '../ui/people'
import { ProjectHeading } from '../ui/project-heading'
import { WorkflowRules } from '../ui/workflow-field'

const Reports = lazy(() => import('../features/analytics/reports').catch(() => ({
  default: () => <div role="alert" className="empty">
    分析页面加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function ProjectPages({ page, show, rows, openIssues, jump, position }: SubprojectProps & ReleaseNavigation & {
  page: string
  show: (name: string) => void
}) {
  const { project, issues, user, go, open } = useApp()
  const active = issues.filter((i) => !i.duplicateOf && i.state !== acceptanceState)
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
          <Subprojects rows={rows} openIssues={openIssues} />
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
        <Suspense fallback={<ChunkSkeleton label={pageTitle(page)} layout={page === '版本管理' ? 'table' : 'report'} embedded />}>
          <Reports release={page === '版本管理'} jump={jump} position={position} />
        </Suspense>}
      {page === '团队成员' && <MemberAccess rows={rows} />}
    </section>
  )
}
