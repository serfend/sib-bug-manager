import { useState } from 'react'
import { useBrowse } from '../../core/journey'
import { SearchForm } from '../../ui/search-form'
import { caseResults } from '../../../../shared/defect-fields.mjs'
import { issueKey, priorities as casePriorities, prioritiesFor, statesFor } from '../../../../shared/workspace.mjs'
import type { TestPlan } from '../../../../shared/workspace-types'
import { useApp, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { PlanSummary } from './plan-settings'
import { dailyExecution, percent, planBreakdown, planProgress } from './plan-metrics.mjs'

type Dimension = 'result' | 'state' | 'priority' | 'casePriority'
const caseLabels = [...casePriorities.map((p, i) => 'P' + i + ' ' + p), '未设置']

function ExecutionTrend({ plan }: { plan: TestPlan }) {
  const [days, range] = useBrowse('days:' + plan.id, 7)
  const rows = dailyExecution(plan.cases, days)
  const max = Math.max(1, ...rows.map((row) => row.attempts))
  return <section className="execution-trend">
    <SearchForm className="compact" label="每日执行筛选" onReset={() => range(7)}>
      <h3 className="grow">每日执行</h3>
      <select value={days} aria-label="每日执行范围" onChange={(e) => range(+e.target.value)}>
        {[7, 14, 30].map((n) => <option key={n} value={n}>近 {n} 天</option>)}
      </select>
    </SearchForm>
    <div className="execution-days">
      <div><span>日期</span><span>用例数</span><span>执行次数</span></div>
      {rows.slice().reverse().map(({ date, cases, attempts }) => <div key={date.getTime()}>
        <span title={date.toLocaleDateString('zh-CN')}>{date.getMonth() + 1}/{date.getDate()}</span>
        <span><progress aria-hidden value={cases} max={max} />{cases}</span>
        <span><progress aria-hidden value={attempts} max={max} />{attempts}</span>
      </div>)}
    </div>
  </section>
}

function Distribution({ name, labels, counts, show, byState }: {
  name: string; labels: string[]; counts: number[]; show: (value: number) => void; byState?: boolean
}) {
  const total = counts.reduce((sum, n) => sum + n, 0)
  return <section>
    <h3>{name}</h3>
    {counts.map((n, i) => {
      const label = labels[i]
      return <button className="plan-bar" key={label} disabled={!n} onClick={() => show(i)}
        aria-label={name + '：' + label + ' ' + n + '，' + percent(n, total)}>
        <span>{label}</span><progress className={byState ? 'plan-state-bar s' + i : undefined}
          value={n} max={total || 1} /><b>{n}</b><small>{percent(n, total)}</small>
      </button>
    })}
  </section>
}

export function PlanReport({ plan, issues: linked, progress }: {
  plan: TestPlan; issues: Issue[]; progress: ReturnType<typeof planProgress>
}) {
  const { project, directory, open, visitPlan } = useApp()
  const issues = linked.filter((issue) => !issue.duplicateOf)
  const priorities = prioritiesFor(project.defectProfile)
  const priorityLabels = priorities.map((p, i) => 'P' + i + ' ' + p)
  const labels = { result: caseResults, state: statesFor(project.workflow), priority: priorityLabels, casePriority: caseLabels }
  const [detail, select] = useState<{ dimension: Dimension; value: number }>()
  const { members, modules, attempts, summaries } = planBreakdown(plan.cases, issues, plan.id)
  const names = new Map(directory.map((m) => [m.id, m.name]))
  const person = (id: number) => names.get(id) ?? '成员 #' + id
  const close = () => select(undefined)
  const cases = detail?.dimension === 'result' || detail?.dimension === 'casePriority'
  return <>
    <PlanSummary plan={plan} />
    <dl className="report-totals">
      <div><dt>用例数</dt><dd>{progress.total}</dd></div>
      <div><dt>待执行</dt><dd>{progress.counts[0]}</dd></div>
      <div><dt>执行次数</dt><dd>{attempts}</dd></div>
      <div><dt>缺陷数</dt><dd>{issues.length}</dd></div>
      {linked.length > issues.length && <div><dt>重复缺陷</dt><dd>{linked.length - issues.length}</dd></div>}
      {summaries > 0 && <div><dt>旧版摘要</dt><dd>{summaries}</dd></div>}
    </dl>
    <div className="plan-report">
      <Distribution name="执行结果分布" labels={labels.result} counts={progress.counts}
        show={(value) => select({ dimension: 'result', value })} />
      <section>
        <h3>成员执行情况</h3>
        <div className="report-members">
          <div><span>成员</span><span>指派</span><span>待执行</span><span>末次执行</span><span>执行次数</span></div>
          {Array.from(members, ([id, m]) => <div key={id}>
            <span>{id ? person(id) : '未指派'}</span><span>{m.assigned}</span><span>{m.pending}</span>
            <span>{m.latest}</span><span>{m.attempts}</span>
          </div>)}
        </div>
        {!members.size && <small>暂无数据</small>}
      </section>
      <Distribution name="缺陷状态分布" labels={labels.state} byState
        counts={labels.state.map((_, i) => issues.filter((issue) => issue.state === i).length)}
        show={(value) => select({ dimension: 'state', value })} />
      <Distribution name="缺陷属性分布 · 优先级" labels={labels.priority}
        counts={priorities.map((_, i) => issues.filter((issue) => issue.priority === i).length)}
        show={(value) => select({ dimension: 'priority', value })} />
      <section>
        <h3>缺陷模块分布</h3>
        {Array.from(modules, ([name, m]) => <div key={name} className="module-count">
          <span>{name || '无模块'}</span><small>{m.cases} 个用例</small><b>{m.defects} 个缺陷</b>
        </div>)}
        {!modules.size && <small>暂无数据</small>}
      </section>
      <Distribution name="执行用例优先级" labels={caseLabels}
        counts={caseLabels.map((_, i) => plan.cases.filter((c) => (c.priority ?? casePriorities.length) === i).length)}
        show={(value) => select({ dimension: 'casePriority', value })} />
      <ExecutionTrend plan={plan} />
      <section>
        <h3>测试计划对比</h3>
        <div className="plan-comparison">
          <div><span>计划</span><span>已测 / 总数</span><span>通过率</span></div>
          {project.testPlans?.map((p) => {
            const stats = p.id === plan.id ? progress : planProgress(p.cases)
            return <div key={p.id} aria-current={p.id === plan.id}>
              <span>{p.name}</span><span>{stats.tested} / {stats.total}</span><span>{stats.passRate}</span>
            </div>
          })}
        </div>
      </section>
    </div>
    {detail && <Modal title={(cases ? '用例' : '缺陷') + ' · ' +
      labels[detail.dimension][detail.value]} close={close}>
      {detail.dimension === 'result' && <button className="link" onClick={() => {
        close()
        visitPlan({ project: project.id, plan: plan.id, result: detail.value })
      }}>在执行用例中查看</button>}
      {!cases && <button className="link" onClick={() => {
        close()
        visitPlan({ project: project.id, plan: plan.id, tab: 1, filter: { [detail.dimension]: detail.value } })
      }}>在关联缺陷中查看</button>}
      <div className="report-detail">
        {cases ?
          plan.cases.filter((c) => detail.dimension === 'result' ? c.result === detail.value :
            (c.priority ?? casePriorities.length) === detail.value).map((c) => <div key={c.id}>
            <button className="link" onClick={() => {
              close()
              visitPlan({ project: project.id, plan: plan.id, caseId: c.id })
            }}>{c.code} · {c.title}</button>
            <small>{c.module || '无模块'} · {c.executor ? '执行人：' + person(c.executor) :
              c.assignee ? '指派：' + person(c.assignee) : '未指派'}</small>
          </div>) :
          issues.filter((i) => (detail.dimension === 'state' ? i.state : i.priority) === detail.value)
            .map((i) => <button key={i.id} onClick={() => { close(); open(i.id) }}>
              {issueKey(i.id)} · {i.title}
            </button>)}
      </div>
    </Modal>}
  </>
}
