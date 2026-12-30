import { useState } from 'react'
import { useBrowse } from '../../core/journey'
import { SearchForm } from '../../ui/search-form'
import { Archive, ArchiveRestore, ClipboardCheck, FilePlus2, MessageSquareText, Snowflake } from 'lucide-react'
import { canWriteBaselines, canWriteTests } from '../../../../shared/permissions.mjs'
import type { LibraryVersion, TestBaseline, TestPlan } from '../../../../shared/workspace-types'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { memberName } from './library-versions'
import { freezeError, reviewProgress } from './baseline-rules'
import { BaselineAction, FreezeBaseline, ReviewCase } from './baseline-dialogs'
import { TestDataTools } from './test-data'
import { canImportBaseline } from '../../../../shared/test-data.mjs'
import './baselines.css'

type Props = { plan?: TestPlan; selectPlan: (id: number) => void; choosePlan: (id: number) => void; initialBaseline?: number }
type Dialog =
  | { kind: 'freeze'; plan: TestPlan }
  | { kind: 'review'; baseline: TestBaseline; item: LibraryVersion }
  | { kind: 'complete' | 'plan'; baseline: TestBaseline }

export function TestBaselines(props: Props) {
  const { project, user } = useApp()
  return <ProjectBaselines key={project.id + ':' + user.id} {...props} />
}

function ProjectBaselines({ plan, selectPlan, choosePlan, initialBaseline }: Props) {
  const { project, user, directory } = useApp()
  const editable = canWriteBaselines(user, project.id)
  const all = project.baselines ?? []
  const [dialog, show] = useState<Dialog>()
  const [selected, select] = useBrowse('baseline:id', initialBaseline)
  const [search, setSearch] = useBrowse('baseline:search', '')
  const [filter, setFilter] = useBrowse('baseline:filter', '')
  const [oldest, setOldest] = useBrowse('baseline:oldest', false)
  const q = search.trim().toLowerCase()
  const error = freezeError(plan)
  const rows = all.filter((b) => {
    if (q && !(b.name + ' ' + b.planName).toLowerCase().includes(q)) return false
    if (filter === '待我评审') return b.reviewer === user.id && b.completed == null
    if (filter === '我创建的') return b.owner === user.id
    if (filter === '当前计划') return b.planId === plan?.id
    return !filter || reviewProgress(b).status === filter
  }).sort((a, b) => (oldest ? 1 : -1) * (a.created - b.created || a.id - b.id))
  const active = rows.find((b) => b.id === selected) ?? rows[0]
  const close = () => show(undefined)
  function focus(id: number) {
    setSearch('')
    setFilter('')
    select(id)
    close()
  }
  const dataTools = (exampleOnly = false) => <TestDataTools scope={{ module: 'baselines', current: active }}
    writable={canImportBaseline(user, project)} empty={!all.length} exampleOnly={exampleOnly}
    saved={({ baselineId, planId }) => {
      if (baselineId) focus(baselineId)
      if (planId) choosePlan(planId)
    }} />
  return <section aria-label="测试基线" className="baselines">
    <SearchForm className="plan-tools baseline-tools" label="基线筛选"
      onReset={() => { setSearch(''); setFilter(''); setOldest(false) }} extra={<>
        <small>{rows.length} 条基线</small>
        <span className="grow" />
        {dataTools()}
        {editable && <button className="btn primary" title={error || undefined} disabled={!!error}
          onClick={() => plan && show({ kind: 'freeze', plan })}><Snowflake size={16} />冻结基线</button>}
      </>}>
      <input type="search" aria-label="搜索基线" placeholder="基线名称或来源计划" value={search}
        onChange={(e) => setSearch(e.target.value)} />
      <select aria-label="筛选基线" value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="">全部基线</option>
        {['当前计划', '待我评审', '我创建的', '评审中', '已通过', '已驳回'].map((value) =>
          <option key={value}>{value}</option>)}
      </select>
      <select aria-label="基线排序" value={oldest ? 'asc' : 'desc'} onChange={(e) => setOldest(e.target.value === 'asc')}>
        <option value="desc">最新冻结</option><option value="asc">最早冻结</option>
      </select>
    </SearchForm>
    {editable && error && <div className="baseline-hint" role="status">{error}</div>}
    {!active ? <div className="empty"><Archive />{all.length ? '无匹配基线' : <>项目暂无测试基线{dataTools(true)}</>}</div> :
      <div className="baseline-layout">
        <section className="baseline-list" aria-label="基线列表">
          {rows.map((b) => {
            const { status, reviewed, total } = reviewProgress(b)
            return <button key={b.id} aria-label={'查看基线 ' + b.name} aria-pressed={active.id === b.id}
              onClick={() => select(b.id)}>
              <strong>{b.name}</strong>
              <span><b data-status={status}>{status}</b> · 已评 {reviewed} / {total}</span>
              <small>{memberName(directory, b.reviewer)} · {stamp(b.created)}</small>
            </button>
          })}
        </section>
        <BaselineDetail key={active.id} baseline={active} show={show} selectPlan={selectPlan} />
      </div>}
    {dialog?.kind === 'freeze' && <FreezeBaseline original={dialog.plan} plan={plan} close={close} saved={focus} />}
    {dialog?.kind === 'review' && <ReviewCase baseline={dialog.baseline} item={dialog.item} close={close} />}
    {(dialog?.kind === 'complete' || dialog?.kind === 'plan') &&
      <BaselineAction action={dialog.kind} baseline={dialog.baseline} close={close}
        saved={dialog.kind === 'complete' ? focus : (id) => { close(); selectPlan(id) }} />}
  </section>
}

function BaselineDetail({ baseline, show, selectPlan }: {
  baseline: TestBaseline; show: (dialog: Dialog) => void; selectPlan: Props['selectPlan']
}) {
  const { user, project, directory } = useApp()
  const [search, setSearch] = useBrowse('baseline:search:' + baseline.id, '')
  const [filter, setFilter] = useBrowse('baseline:filter:' + baseline.id, '')
  const q = search.trim().toLowerCase()
  const { completed, total, reviewed, passed, rejected, ready, approved, status } = reviewProgress(baseline)
  const editable = canWriteBaselines(user, project.id)
  const reviewer = editable && !completed && baseline.reviewer === user.id
  const decisions = new Map(baseline.decisions.map((d) => [d.sourceId, d]))
  const references = new Map(baseline.references?.map((d) => [d.sourceId, d]))
  const items = baseline.items.filter((item) =>
    (!filter || (decisions.get(item.id)?.result ?? '待评审') === filter) &&
    (!q || [item.code, item.title, item.module].some((s) => s.toLowerCase().includes(q))))
  const original = project.testPlans?.some((p) => p.id === baseline.planId)
  return <section className="baseline-detail" aria-label="基线详情">
    <div className="baseline-heading">
      <h3>{baseline.name}</h3>
      <b data-status={status}>{status}</b>
      {reviewer && <button className="btn primary" disabled={!ready}
        onClick={() => show({ kind: 'complete', baseline })}><ClipboardCheck size={16} />完成评审</button>}
      {approved && editable && canWriteTests(user, project.id) && <button className="btn primary"
        onClick={() => show({ kind: 'plan', baseline })}><FilePlus2 size={16} />生成新计划</button>}
    </div>
    <div className="baseline-meta">
      <span>来源计划：{baseline.planName}</span>
      {original && <button className="link" onClick={() => selectPlan(baseline.planId)}>打开来源计划</button>}
      <span>负责人：{memberName(directory, baseline.owner)}</span>
      <span>评审人：{memberName(directory, baseline.reviewer)}</span>
      <span>冻结于 {stamp(baseline.created)}</span>
      {baseline.completed != null && <span>完成于 {stamp(baseline.completed)}</span>}
    </div>
    {baseline.description && <div className="baseline-description">{baseline.description}</div>}
    <div className="baseline-progress">
      <span>已评 {reviewed} / {total}</span>
      <progress aria-label="评审进度" value={reviewed} max={total || 1} />
      <span data-status="通过">通过 {passed}</span><span data-status="驳回">驳回 {rejected}</span>
    </div>
    <SearchForm className="plan-tools baseline-filters" label="基线用例筛选"
      onReset={() => { setSearch(''); setFilter('') }} extra={<small>{items.length} 个用例</small>}>
      <input type="search" aria-label="搜索基线用例" placeholder="用例编号、标题或模块"
        value={search} onChange={(e) => setSearch(e.target.value)} />
      <select aria-label="筛选评审结论" value={filter} onChange={(e) => setFilter(e.target.value)}>
        <option value="">全部结论</option>
        {['待评审', '通过', '驳回'].map((value) => <option key={value}>{value}</option>)}
      </select>
    </SearchForm>
    {!items.length && <div className="empty"><ArchiveRestore />无匹配用例</div>}
    {items.map((item) => {
      const decision = decisions.get(item.id)
      const reference = references.get(item.id)
      const open = () => show({ kind: 'review', baseline, item })
      return <article className="baseline-item" key={item.id}>
        <div>
          <small>{item.code} · v{item.version} · {item.module || '无模块'}</small>
          <button className="link" aria-label={'查看冻结版本 ' + item.code} onClick={open}>{item.title}</button>
          {decision && <small>{memberName(directory, decision.user)} · {stamp(decision.time)}</small>}
          {decision?.comment && <div className="baseline-comment">{decision.comment}</div>}
          {reference && <div className="baseline-comment">导入参考：{reference.result}{reference.comment && ' · ' + reference.comment}</div>}
        </div>
        {reviewer && !decision ?
          <button className="btn" aria-label={'评审 ' + item.code} onClick={open}>
            <MessageSquareText size={15} />评审
          </button> :
          <b data-status={decision?.result}>{decision?.result ?? '待评审'}</b>}
      </article>
    })}
  </section>
}
