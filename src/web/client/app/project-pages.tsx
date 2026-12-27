import { ChevronRight, UserPlus } from 'lucide-react'
import { issueKey } from '../../../shared/workspace.mjs'
import { isAdmin } from '../../../shared/permissions.mjs'
import { useApp } from '../core/workspace'
import { MemberAccess } from '../features/accounts/members'
import { Metrics } from '../features/analytics/metrics'
import { Analytics, ReleaseReview } from '../features/analytics/reports'
import { Priority, Status } from '../ui/issue-fields'
import { Person } from '../ui/people'

export function ProjectPages({ page, show }: { page: string; show: (name: string) => void }) {
  const { issues, user, go, open } = useApp()
  const active = issues.filter((i) => i.state !== 3)
  return (
    <section className="secondary">
      <div className="heading">
        <h1>{page}</h1>
        <div className="grow" />
        {page === '团队成员' && isAdmin(user) && (
          <button className="btn primary" onClick={() => show('邀请成员')}>
            <UserPlus size={16} />
            邀请成员
          </button>
        )}
      </div>
      {page === '项目概览' && (
        <>
          <Metrics
            issues={issues}
            history
            choose={(v) => go('缺陷管理', v === -1 ? {} : { state: v })}
          />
          <h3>紧急与高优先级 · 未关闭</h3>
          {!active.some((i) => i.priority <= 1) && <div className="empty">暂无紧急或高优先级缺陷</div>}
          {active
            .filter((i) => i.priority <= 1)
            .sort((a, b) => a.priority - b.priority || b.updated - a.updated)
            .map((i) => (
              <button key={i.id} className="flat-row" onClick={() => open(i.id)}>
                <span className="dim">{issueKey(i.id)}</span>
                <Priority value={i.priority} />
                <strong className="truncate grow">{i.title}</strong>
                <Status value={i.state} />
                <Person id={i.owner} />
                <ChevronRight size={16} />
              </button>
            ))}
        </>
      )}
      {page === '版本管理' && <ReleaseReview />}
      {page === '统计分析' && <Analytics />}
      {page === '团队成员' && <MemberAccess />}
    </section>
  )
}
