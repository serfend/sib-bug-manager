import { useLayoutEffect, useRef } from 'react'
import { CalendarDays, ChevronRight, ClipboardList, FileText, Layers3, Play, Tag, UserRound } from 'lucide-react'
import { caseResults } from '../../../../shared/defect-fields.mjs'
import { versionsFor } from '../../../../shared/project-versions.mjs'
import type { TestPlan } from '../../../../shared/workspace-types'
import { useBrowse } from '../../core/journey'
import { storageKey } from '../../core/api'
import { pages } from '../../core/navigation'
import { useApp } from '../../core/workspace'
import { Avatar } from '../../ui/people'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { localDay } from '../today/tasks.mjs'
import { caseMember, ResultIcon } from './case-runs'
import { percent, planProgress } from './plan-metrics.mjs'
import './plan-overview.css'

type Progress = ReturnType<typeof planProgress>
const order = [1, 4, 3, 2, 0]

function ProgressBar({ progress }: { progress: Progress }) {
  return <span className="plan-meter" aria-hidden>
    {order.map((i) => progress.counts[i] > 0 &&
      <span key={i} data-outcome={i} style={{ flex: progress.counts[i] }} />)}
  </span>
}

function stateOf(plan: TestPlan) {
  return plan.details?.state ?? (plan.cases.some((c) => c.result) ? '进行中' : '未开始')
}

export function PlanState({ plan }: { plan: TestPlan }) {
  const state = stateOf(plan)
  return <span className="plan-state" data-state={state}>{state}</span>
}

function isOverdue(plan: TestPlan, today: string) {
  return plan.details?.state !== '已完成' && !!plan.details?.dueDate && plan.details.dueDate < today
}

export function PlanMeta({ plan }: { plan: TestPlan }) {
  const { directory, project } = useApp()
  if (!plan.details) return null
  const { owner, category, startDate, dueDate, targetVersion } = plan.details
  const version = targetVersion == null ? '' : versionsFor(project.versionCatalog).items[targetVersion]?.name
  return <div className="plan-meta">
    <span><Layers3 size={14} />{category}</span>
    <span><UserRound size={14} />{caseMember(directory, owner)}</span>
    {version && <span><Tag size={14} />{version}</span>}
    {(startDate || dueDate) && <span className={isOverdue(plan, localDay()) ? 'overdue' : undefined}>
      <CalendarDays size={14} />{startDate && dueDate ? startDate + ' 至 ' + dueDate :
        startDate ? startDate + ' 开始' : dueDate + ' 截止'}
    </span>}
  </div>
}

function rememberedPlans(key: string): number[] {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(stored)) return stored.filter(Number.isSafeInteger)
  } catch { /* The review can still be started without browser storage. */ }
  return []
}

export function ReviewPicker({ plans, initial }: { plans: TestPlan[]; initial?: number[] }) {
  const { directory, project, user, visitPlan } = useApp()
  const key = storageKey('sib.review.plans.' + user.id + '.' + project.id)
  const [selection, setSelection] = useBrowse('review:selection', () => initial ?? rememberedPlans(key))
  const checked = new Set(selection)
  const selected = plans.filter((p) => checked.has(p.id))
  const [query, search] = useBrowse('plans:query', '')
  const [scope, filter] = useBrowse('plans:scope', '全部')
  const [mine, setMine] = useBrowse('plans:mine', false)
  const today = localDay()
  const versions = versionsFor(project.versionCatalog).items
  const rows = plans.map((plan) => {
    const { owner, targetVersion, category } = plan.details ?? {}
    const version = targetVersion == null ? '' : versions[targetVersion]?.name
    return { plan, category: category ?? '普通测试', version, owner: caseMember(directory, owner) }
  }).filter(({ plan, owner, version, category }) =>
    (!mine || plan.details?.owner === user.id) &&
    [plan.name, owner, version, category].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const matches = (plan: TestPlan, value: string) => value === '全部' ||
    (value === '已逾期' ? isOverdue(plan, today) : stateOf(plan) === value)
  const visible = rows.filter(({ plan }) => matches(plan, scope))
  const count = visible.filter(({ plan }) => checked.has(plan.id)).length
  function toggle(ids: number[], value: boolean) {
    const next = new Set(checked)
    for (const id of ids) {
      if (value) next.add(id)
      else next.delete(id)
    }
    setSelection([...next])
  }
  function start(group: TestPlan[]) {
    if (!group.length) return
    const ids = group.map((p) => p.id)
    try { localStorage.setItem(key, JSON.stringify(ids)) } catch { /* Optional preference. */ }
    const active = group.find(p => p.cases.some(c => !c.result)) ?? group[0]
    visitPlan({ project: project.id, plan: active.id, reviewIds: ids })
  }
  function reset() {
    search('')
    filter('全部')
    setMine(false)
  }
  return <section className="plan-index" aria-label="选择评审计划">
    <div className="heading plan-head review-picker-head">
      <h1>测试评审</h1><span className="grow" />
      <button className="btn" onClick={() => visitPlan({ project: project.id }, pages[5])}>
        <FileText size={16} />计划文档</button>
      <button className="btn primary" disabled={!selected.length} onClick={() => start(selected)}>
        <Play size={15} />开始评审</button>
    </div>
    {!plans.length ? <div className="empty"><ClipboardList />暂无测试计划</div> : <>
    <SearchForm className="plan-tools compact" label="测试计划筛选" onReset={reset}
      extra={<div className="review-picked">
        <span aria-live="polite">已选 <b>{selected.length}</b> 个计划 · {selected.reduce((n, p) => n + p.cases.length, 0)} 个用例</span>
        {!!selected.length && <button className="link" onClick={() => setSelection([])}>清空选择</button>}
      </div>}>
      <SearchInput className="plan-search" placeholder="搜索计划、负责人或版本" value={query} onChange={search} />
      <button className="btn" aria-pressed={mine} onClick={() => setMine(!mine)}>
        <UserRound size={15} />我负责的
      </button>
    </SearchForm>
    <div className="plan-scopes" role="group" aria-label="按计划状态筛选">
      {['全部', '未开始', '进行中', '已完成', '已逾期'].map((value) => <button key={value}
        aria-pressed={value === scope} onClick={() => filter(value)}>
        {value}<span>{rows.filter(({ plan }) => matches(plan, value)).length}</span>
      </button>)}
    </div>
    <div className="review-plan-row review-select-all">
      <input type="checkbox" aria-label="全选筛选计划" disabled={!visible.length}
        ref={(el) => { if (el) el.indeterminate = count > 0 && count < visible.length }}
        checked={!!visible.length && visible.length === count}
        onChange={(e) => toggle(visible.map(({ plan }) => plan.id), e.target.checked)} />
      <div className="plan-index-head">
      <span>计划名称</span><span>状态</span><span>负责人</span><span>截止日期</span>
      <span>执行进度</span><span>失败 / 受阻</span>
      </div>
      <span className="review-mobile-all">全选当前筛选</span>
    </div>
    {visible.map(({ plan, owner, version, category }) => {
      const progress = planProgress(plan.cases)
      const { tested, total, counts } = progress
      const overdue = isOverdue(plan, today)
      return <div key={plan.id} className="review-plan-row">
        <input type="checkbox" aria-label={'选择计划 ' + plan.name} checked={checked.has(plan.id)}
          onChange={(e) => toggle([plan.id], e.target.checked)} />
        <button className="flat-row" aria-label={'评审 ' + plan.name} title="单独评审此计划" onClick={() => start([plan])}>
        <span className="plan-index-name"><ClipboardList size={18} /><strong className="truncate" title={plan.name}>
          {plan.name}</strong><small className="truncate">{[category, version].filter(Boolean).join(' · ')}</small>
        </span>
        <PlanState plan={plan} />
        <span className="plan-person"><Avatar size={22} member={directory.find((m) => m.id === plan.details?.owner)} />
          <span className="truncate" title={owner}>{owner}</span></span>
        <span className={overdue ? 'overdue' : undefined}>{plan.details?.dueDate || '无截止日'}{overdue && ' 逾期'}</span>
        <span className="plan-index-rate"><span>已测 {tested} / {total}</span><b>{percent(tested, total)}</b>
          <ProgressBar progress={progress} /></span>
        <span className="plan-index-risks">
          {[4, 3].map((i) => <span key={i} data-outcome={counts[i] ? i : 0} title={caseResults[i]}
            aria-label={caseResults[i] + ' ' + counts[i]}><ResultIcon result={i} />{counts[i]}</span>)}
        </span>
        <ChevronRight size={16} />
        </button>
      </div>
    })}
    {!visible.length && <div className="empty"><ClipboardList />没有符合条件的计划
      <button className="link" onClick={reset}>清空筛选</button></div>}
    </>}
  </section>
}

export function ReviewGroup({ plans, current, pick }: {
  plans: TestPlan[]; current: number; pick: (id: number) => void
}) {
  const progress = planProgress(plans.flatMap((p) => p.cases))
  const active = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = active.current
    const strip = button?.parentElement
    if (!button || !strip) return
    const right = button.offsetLeft + button.offsetWidth
    if (button.offsetLeft < strip.scrollLeft) strip.scrollLeft = button.offsetLeft
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth
  }, [current])
  return <section className="review-group" aria-label="评审总进度">
    <div className="review-total">
      <strong>总进度 {percent(progress.tested, progress.total)}</strong>
      <ProgressBar progress={progress} />
      <span>已测 {progress.tested} / {progress.total}</span>
      <span>通过率 {progress.passRate}</span>
      <span>失败 {progress.counts[4]} · 受阻 {progress.counts[3]}</span>
    </div>
    <div className="review-switcher" role="group" aria-label="已选计划">
      {plans.map((plan) => {
        const { tested, total } = planProgress(plan.cases)
        return <button key={plan.id} title={plan.name} aria-pressed={plan.id === current}
          ref={plan.id === current ? active : undefined}
          onClick={() => pick(plan.id)}>
          <span className="truncate">{plan.name}</span><small>{tested}/{total}</small>
        </button>
      })}
    </div>
  </section>
}

export function ExecutionProgress({ progress, result, filter, start, disabled }: {
  progress: Progress; result: string; filter: (value: string) => void; start?: () => void; disabled: boolean
}) {
  const { tested, total, counts, passRate } = progress
  return <div className="plan-progress execution-progress">
    <div className="progress-summary">
      <strong>{percent(tested, total)}</strong>
      <div><span>本计划已测 {tested} / {total}</span><span>通过率 {passRate}</span>
        <ProgressBar progress={progress} /></div>
    </div>
    <div className="result-shortcuts" role="group" aria-label="按执行结果筛选">
      {[0, 1, 4, 3, 2].map((i) => <button key={i} data-outcome={i} aria-pressed={result === String(i)}
        onClick={() => filter(result === String(i) ? '' : String(i))}>
        <ResultIcon result={i} />{caseResults[i]} <strong>{counts[i]}</strong>
      </button>)}
    </div>
    {start && <button className="btn primary" disabled={disabled} onClick={start}>
      <Play size={15} />{tested ? '继续执行' : '开始执行'}
    </button>}
  </div>
}
