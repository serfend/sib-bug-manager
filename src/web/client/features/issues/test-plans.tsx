import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, BookOpen, Bug, ClipboardCheck, ClipboardPenLine, Copy, Ellipsis, FileChartColumn, Funnel, History, Link2, ListChecks, Pencil, Plus, Snowflake, X } from 'lucide-react'
import { BrowseMemory, useBrowse } from '../../core/journey'
import { baselinePage, libraryPage } from '../../core/navigation'
import { isProblemResult } from './run-evidence.mjs'
import { caseHistory, caseResults, testLinksOf } from '../../../../shared/defect-fields.mjs'
import { canCreateIssue, canWriteTests, issueScope } from '../../../../shared/permissions.mjs'
import { issueKey, priorities } from '../../../../shared/workspace.mjs'
import { planProgress } from './plan-metrics.mjs'
import { PlanReport } from './plan-report'
import { TestLibrary } from './test-library'
import { TestBaselines } from './baselines'
import { FreezeBaseline } from './baseline-dialogs'
import { freezeError } from './baseline-rules'
import { PlanSettings } from './plan-settings'
import { CaseDefects } from './case-defects'
import { BulkCases } from './bulk-cases'
import { executionData, executionModules, matchesModule } from './execution-columns.mjs'
import { CaseResultSelect, ExecutionTable } from './execution-table'
import { ExecutionToolbar, initialExecutionView, type ExecutionDisplay } from './execution-toolbar'
import type { TestLink, TestCase, TestPlan } from '../../../../shared/workspace-types'
import { useApp, type Issue } from '../../core/workspace'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import { MemberPicker, memberOptions } from '../../ui/member-picker'
import type { PlanArrival } from '../../core/navigation'
import { CaseHistory, RecordRun, caseMember, casePriority } from './case-runs'
import './case-runs.css'

type Form = { type: '添加用例' | '编辑用例'; item?: TestCase }
type Create = (link: TestLink) => void
const planTabs = ['执行用例', '关联缺陷', '计划报告']

function CaseForm({ form, plan, close }: {
  form: Form; plan: TestPlan; close: () => void
}) {
  const { change, members, directory, project } = useApp()
  const [saving, save] = useSubmission()
  const [base, setBase] = useState(form.item)
  const initial = base?.title ?? ''
  const [title, setTitle] = useState(initial)
  const [code, setCode] = useState(base?.code ?? '')
  const [module, setModule] = useState(base?.module ?? '')
  const [assignee, setAssignee] = useState(base?.assignee ?? null)
  const [priority, setPriority] = useState(base?.priority ?? null)
  const [planId] = useState(plan.id)
  const [rev, setRev] = useState(plan.rev)
  const collaborators = members.filter((m) => canWriteTests(m, project.id))
  const unavailable = assignee !== null && !collaborators.some((m) => m.id === assignee)
  const reassigned = assignee !== (base?.assignee ?? null)
  const reprioritized = priority !== (base?.priority ?? null)
  const status = { busy: saving, modified: title !== initial || code !== (base?.code ?? '') ||
    module !== (base?.module ?? '') || reassigned || reprioritized }
  usePageGuard(status)
  const switched = planId !== plan.id
  const latest = !switched && base && plan.cases.find((item) => item.id === base.id)
  const stale = switched || rev !== plan.rev || (base && !latest)
  const dismiss = () => { if (canDiscard(status)) close() }
  const disabled = stale || saving || !title.trim() || !code.trim() || !status.modified ||
    (reassigned && unavailable)
  function acceptRevision() {
    // Carry forward remote edits to fields the user never changed.
    if (base && latest) {
      if (title === base.title) setTitle(latest.title)
      if (code === base.code) setCode(latest.code)
      if (module === base.module) setModule(latest.module)
      if (!reassigned) setAssignee(latest.assignee ?? null)
      if (!reprioritized) setPriority(latest.priority ?? null)
      setBase(latest)
    }
    setRev(plan.rev)
  }
  function submit() {
    if (disabled) return
    return save(async () => {
      const id = await change({ kind: 'testPlan', action: 'saveCase', planId, rev, caseId: base?.id,
        fields: { code, title, module,
          assignee: reassigned ? assignee : undefined, priority: reprioritized ? priority : undefined } },
      '用例已保存')
      if (id === undefined) return
      close()
    })
  }
  return (
    <Modal small title={form.type} close={dismiss} footer={<>
      <button className="btn" disabled={saving} onClick={dismiss}>取消</button>
      <button className="btn primary" type="submit" form="plan-form" disabled={disabled}>保存</button>
    </>}>
      <form id="plan-form" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {stale && !saving && <div className="warning case-conflict" role="alert">
          计划已更新：{latest ? [latest.code, latest.title, latest.module || '无模块',
            caseMember(directory, latest.assignee), casePriority(latest.priority)].join(' / ')
            : switched ? '当前计划已切换' : base ? '用例已不存在' : plan?.name}
          {plan && !switched && (!base || latest) &&
            <button type="button" className="btn" onClick={acceptRevision}>确认最新版本</button>}
        </div>}
        <label className="field">用例编号<input disabled={saving} readOnly={!!base?.source} maxLength={40}
          value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <label className="field">用例标题
          <input disabled={saving} readOnly={!!base?.source} maxLength={base?.source ? 256 : 120}
            value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">用例模块<input disabled={saving} readOnly={!!base?.source} maxLength={base?.source ? 128 : 64}
          value={module} onChange={(e) => setModule(e.target.value)} /></label>
        <div className="form-grid case-assignment">
          <label className="field">用例指派人
            <MemberPicker name="用例指派人" disabled={saving} value={assignee ?? 0}
              options={[{ id: 0, name: '未指派' }, ...collaborators]}
              unavailable={caseMember(directory, assignee) + '（不可指派）'}
              onChange={(id) => setAssignee(id || null)} />
          </label>
          <label className="field">用例优先级
            <select disabled={saving} value={priority ?? ''}
              onChange={(e) => setPriority(e.target.value === '' ? null : +e.target.value)}>
              <option value="">未设置</option>
              {priorities.map((p, i) => <option key={p} value={i}>{casePriority(i)}</option>)}
            </select>
          </label>
        </div>
      </form>
    </Modal>
  )
}

function Runs({ plan, issues, edit, create, focusCase, clearFocus, arrival, report }: {
  plan: TestPlan; issues: Issue[]; edit: (form: Form) => void; create: Create
  focusCase?: number; clearFocus: () => void; arrival?: PlanArrival; report: () => void
}) {
  const { user, change, directory, members, open, visitPlan, project } = useApp()
  const editable = canWriteTests(user, project.id)
  const issueWriter = canCreateIssue(user, project, true)
  const key = 'execution:' + plan.id + ':'
  const [q, search] = useBrowse(key + 'query', '')
  const [result, filter] = useBrowse(key + 'result', arrival?.result == null ? '' : String(arrival.result))
  const [moduleFilter, choose] = useBrowse(key + 'module', '')
  const [includeChildren, setChildren] = useBrowse(key + 'children', false)
  const [view, setView] = useBrowse(key + 'view', initialExecutionView)
  const display: ExecutionDisplay = { view, update: (patch) => setView((prev) => ({ ...prev, ...patch })) }
  const [assigneeFilter, setAssignee] = useBrowse(key + 'assignee', '')
  const [priority, setPriority] = useBrowse(key + 'priority', '')
  const [expanded, expand] = useBrowse(key + 'expanded', arrival?.run ? plan.id + ':' + focusCase : '')
  const [more, toggle] = useState(false)
  const [initialRun, chooseRun] = useState(0)
  const [receipt, setReceipt] = useBrowse<{ caseId: number; run: number; result: number } | undefined>(key + 'receipt', undefined)
  const last = receipt && plan.cases.find((item) => item.id === receipt.caseId)
  const confirmed = last && caseHistory(last)[receipt.run - 1]
  const notice = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (receipt) notice.current?.scrollIntoView({ block: 'nearest' })
  }, [receipt])
  function saved(item: TestCase, result: number) {
    // The server checks the exact plan revision, then appends one run. A
    // subsequent retest cannot change this index in the submitted snapshot.
    if (isProblemResult(result)) setReceipt({ caseId: item.id, run: caseHistory(item).length + 1, result })
  }
  const [recording, record] = useState<TestCase>()
  const [linkedId, link] = useState<number>()
  const [selection, setSelection] = useState<{ rev: number; ids: Set<number> }>()
  const [batch, setBatch] = useState<{ rev: number; targets: TestCase[] }>()
  const linked = plan.cases.find((c) => c.id === linkedId)
  const [busy, run] = useSubmission()
  usePageGuard(busy ? { busy } : undefined)
  const modules = executionModules(plan.cases)
  const assignees = new Set(members.filter((m) => canWriteTests(m, project.id)).map((m) => m.id))
  for (const item of plan.cases) if (item.assignee != null) assignees.add(item.assignee)
  const module = modules.includes(moduleFilter) ? moduleFilter : ''
  const assignee = assigneeFilter === 'none' || assignees.has(+assigneeFilter) ? assigneeFilter : ''
  const focused = focusCase && plan.cases.find((c) => c.id === focusCase)
  const matching = plan.cases.filter((c) => (!focusCase || c.id === focusCase) && (!result || c.result === +result) &&
    (!assignee || String(c.assignee ?? 'none') === assignee) &&
    (!priority || String(c.priority ?? 'none') === priority) &&
    matchesModule(c.module, module, includeChildren) && (c.code + ' ' + c.title).toLowerCase().includes(q.toLowerCase().trim()))
  const selected = editable && selection?.rev === plan.rev ? selection.ids : new Set<number>()
  function toggleCase(id: number, checked: boolean) {
    const ids = new Set(selected)
    if (checked) ids.add(id)
    else ids.delete(id)
    setSelection({ rev: plan.rev, ids })
  }
  const counts = new Map<number, number>()
  for (const i of issues) {
    const ids = new Set(testLinksOf(i).filter((l) => l.planId === plan.id).map((l) => l.caseId))
    for (const id of ids) if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const data = executionData(directory, counts)
  const cases = data.sort(matching, view.sort, view.asc)
  const picked = cases.filter((c) => selected.has(c.id))
  function execute(item: TestCase, result: number) {
    if (!editable || busy) return
    run(async () => {
      const id = await change({ kind: 'testPlan', action: 'execute', planId: plan.id, rev: plan.rev,
        caseId: item.id, result }, '已更新执行结果')
      if (id !== undefined) saved(item, result)
    })
  }
  const next = cases.find((item) => !item.result && item.id !== last?.id)
  const related = receipt && issues.filter((issue) => testLinksOf(issue).some((l) =>
    l.planId === plan.id && l.caseId === receipt.caseId && l.run === receipt.run))
  const activeCount = [module, result, assignee, priority, includeChildren, view.sort].filter(Boolean).length
  return (
    <section aria-label="执行用例" className={'runs' + (more ? ' show-tools' : '')}>
      {focusCase && <div className="focused-case">
        <span>定位用例 · {focused ? focused.code : '用例不可用'}</span>
        <button className="link" onClick={() => {
          setSelection(undefined)
          search('')
          filter('')
          choose('')
          setAssignee('')
          setPriority('')
          clearFocus()
        }}>查看全部用例</button>
      </div>}
      {receipt && last && editable && <div className="run-receipt" ref={notice} role="region" aria-label="本轮执行结果">
        <div><strong>{last.code} · {last.title}</strong>
          <span>第 {receipt.run} 轮 · {caseResults[receipt.result]}（已记录）</span>
          <IconButton name="关闭本轮结果" icon={X} onClick={() => setReceipt(undefined)} /></div>
        <div>
          {confirmed?.executor === user.id && confirmed.result === receipt.result ? <>
            {related?.length ? related.map((i) => <button className="link" key={i.id}
              onClick={() => open(i.id)}>已关联 {issueKey(i.id)}</button>) :
              issueWriter && <button className="btn primary" onClick={() => create({ planId: plan.id, caseId: last.id, run: receipt.run })}>
                <Bug size={15} />为本轮提缺陷</button>}
            {issueScope(user, 'linkTests', project.id) !== 'none' &&
              <button className="btn" onClick={() => { chooseRun(receipt.run); link(last.id) }}>
              <Link2 size={15} />关联已有缺陷</button>}
          </> : <button className="link" onClick={() => visitPlan({ project: project.id, plan: plan.id, caseId: last.id, run: receipt.run })}>
            核对执行历史</button>}
          <button className="link" onClick={() => { setReceipt(undefined); if (next) record(next); else report() }}>
            {next ? '继续执行' : '查看计划报告'}<ArrowRight size={14} /></button>
        </div>
      </div>}
      <div className="plan-tools case-tools" onChangeCapture={(e) => {
        if (e.currentTarget.contains(e.target)) setSelection(undefined)
      }}>
        <input placeholder="搜索用例编号或标题" value={q} onChange={(e) => search(e.target.value)} />
        <button className="btn run-filters" aria-expanded={more} onClick={() => toggle(!more)}>
          <Funnel size={15} />筛选{activeCount ? ' ' + activeCount : ''}</button>
        <div className="quick-run-filters">
          <button aria-pressed={result === '0'} onClick={() => {
            setSelection(undefined); filter(result === '0' ? '' : '0')
          }}>仅未测</button>
          {assignees.has(user.id) && <button aria-pressed={assignee === String(user.id)} onClick={() => {
            setSelection(undefined); setAssignee(assignee === String(user.id) ? '' : String(user.id))
          }}>指派给我</button>}
        </div>
        <select aria-label="筛选模块" value={module} onChange={(e) => choose(e.target.value)}>
          <option value="">全部模块</option>
          {modules.map((m) => <option key={m}>{m}</option>)}
        </select>
        <select aria-label="筛选执行结果" value={result} onChange={(e) => filter(e.target.value)}>
          <option value="">全部结果</option>
          {caseResults.map((r, i) => <option key={r} value={i}>{r}</option>)}
        </select>
        <MemberPicker name="筛选指派人" compact value={!assignee ? -1 : assignee === 'none' ? 0 : +assignee}
          options={[{ id: -1, name: '全部指派人' }, { id: 0, name: '未指派' }, ...memberOptions(directory, assignees, '成员 #')]}
          onChange={(id) => {
            setSelection(undefined)
            setAssignee(id === -1 ? '' : id === 0 ? 'none' : String(id))
          }} />
        <select aria-label="筛选优先级" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">全部优先级</option>
          <option value="none">未设置</option>
          {priorities.map((p, i) => <option key={p} value={i}>{casePriority(i)}</option>)}
        </select>
        <small>{cases.length} 个用例</small>
        <span className="grow" />
        {editable && <button className="btn primary" disabled={busy} onClick={() => edit({ type: '添加用例' })}>
          <Plus size={16} />添加用例
        </button>}
      </div>
      <div className="run-display"><ExecutionToolbar {...display} includeChildren={includeChildren} changeChildren={(value) => {
        setChildren(value)
        setSelection(undefined)
      }} /></div>
      {editable && cases.length > 0 && <div className={'case-bulk-tools' + (picked.length ? ' picked' : '')}>
        <label>
          <input type="checkbox" aria-label="全选当前筛选用例" disabled={busy}
            checked={picked.length === cases.length}
            ref={(box) => { if (box) box.indeterminate = picked.length > 0 && picked.length < cases.length }}
            onChange={(e) => setSelection(e.target.checked
              ? { rev: plan.rev, ids: new Set(cases.map((item) => item.id)) } : undefined)} />
          全选当前筛选
        </label>
        <span aria-live="polite">已选 {picked.length} / {cases.length}</span>
        {!!picked.length && <button className="link" disabled={busy}
          onClick={() => setSelection(undefined)}>取消选择</button>}
        <button className="btn" disabled={busy || !picked.length}
          onClick={() => setBatch({ rev: plan.rev, targets: picked })}>
          <ListChecks size={16} />批量操作
        </button>
      </div>}
      {!cases.length && <div className="empty"><ListChecks />{plan.cases.length ? '无匹配用例' : '暂无用例'}
        {!plan.cases.length && editable && (project.libraryAccess ?? 'maintain') === 'maintain' &&
          <button className="link" onClick={() => visitPlan({ project: project.id, plan: plan.id }, libraryPage)}>从库选用</button>}
        {!!plan.cases.length && <button className="link" onClick={() => {
          search(''); filter(''); choose(''); setPriority(''); setAssignee(''); setSelection(undefined); clearFocus()
        }}>清空用例筛选</button>}
      </div>}
      {view.table && cases.length > 0 ? <ExecutionTable {...display} rows={cases} data={data} planId={plan.id}
        editable={editable} issueWriter={issueWriter} busy={busy} selected={selected} toggleCase={toggleCase} execute={execute}
        record={record} link={link} edit={(item) => edit({ type: '编辑用例', item })}
        create={(item, run) => create({ planId: plan.id, caseId: item.id, ...(run && { run }) })} /> : cases.map((item) => {
        const key = plan.id + ':' + item.id
        const history = caseHistory(item)
        return <article className="plan-case" key={key}>
          <div className={editable ? 'case-bulk-choice' : undefined}>
            {editable && <input type="checkbox" aria-label={'选择用例 ' + item.code}
              disabled={busy} checked={selected.has(item.id)}
              onChange={(e) => toggleCase(item.id, e.target.checked)} />}
            <small>{item.code}{item.source && ' · v' + item.source.version} · {item.module || '无模块'} ·{' '}
              <button className="link" aria-label={'关联缺陷 ' + item.code} onClick={() => link(item.id)}>
                {counts.get(item.id) ?? 0} 个缺陷
              </button> ·{' '}
              <span className={'case-priority-' + (item.priority ?? 'none')}>{casePriority(item.priority)}</span>
            </small>
            <h3>{item.title}</h3>
          </div>
          <div className="case-people">
            <span>指派人：{caseMember(directory, item.assignee)}</span>
            {item.executed != null && <small>
              执行人：{caseMember(directory, item.executor)} · {stamp(item.executed)}
            </small>}
          </div>
          <div className="case-actions">
            <CaseResultSelect item={item} disabled={!editable || busy} execute={execute} />
            {editable && <button className="btn" aria-label={'记录执行 ' + item.code}
              disabled={busy} onClick={() => record(item)}><ClipboardPenLine size={15} />记录执行</button>}
            <button className="case-history-toggle" aria-label={'执行历史 ' + item.code} title="执行历史"
              aria-expanded={expanded === key} onClick={() => expand(expanded === key ? '' : key)}>
              <History size={16} />{history.length}
            </button>
            {editable && <IconButton className="icon-btn wide-action" name={'编辑用例 ' + item.code} icon={Pencil} disabled={busy}
              onClick={() => edit({ type: '编辑用例', item })} />}
            {issueWriter && <IconButton className="icon-btn wide-action" name={'为 ' + item.code + ' 新建缺陷'} icon={Bug} disabled={busy}
              onClick={() => create({ planId: plan.id, caseId: item.id })} />}
            {(editable || issueWriter) &&
              <Popup className="icon-btn narrow-action" name={'用例操作 ' + item.code} tip="用例操作"
                trigger={<Ellipsis size={18} />} align="right" disabled={busy}>
                {(close) => <>
                  <MenuItem onClick={() => { close(); link(item.id) }}><Link2 size={16} />关联缺陷</MenuItem>
                  {issueWriter && <MenuItem onClick={() => { close(); create({ planId: plan.id, caseId: item.id }) }}><Bug size={16} />新建缺陷</MenuItem>}
                  {editable && <MenuItem onClick={() => { close(); edit({ type: '编辑用例', item }) }}><Pencil size={16} />编辑用例</MenuItem>}
                </>}
              </Popup>}
          </div>
          {expanded === key && <CaseHistory code={item.code} source={item.source} history={history}
            execution={{ planId: plan.id, caseId: item.id }}
            createDefect={issueWriter && !busy ? (run) => create({ planId: plan.id, caseId: item.id, run }) : undefined} />}
        </article>
      })}
      {recording && <RecordRun item={recording} plan={plan} saved={saved} close={() => record(undefined)} />}
      {batch && <BulkCases plan={plan} {...batch} close={(saved) => {
        setBatch(undefined)
        if (saved) setSelection(undefined)
      }} />}
      {linked && <CaseDefects plan={plan} item={linked} initialRun={initialRun}
        close={() => { link(undefined); chooseRun(0) }} create={create} />}
    </section>
  )
}

export function TestPlans({ page, plan, issues, select, create, children, saved, arrival }: {
  page: string; plan?: TestPlan; issues: Issue[]; select: (id: number) => void; create: Create; children: ReactNode; saved: boolean
  arrival?: PlanArrival
}) {
  const { user, project, visitPlan, changePlanTab, directory } = useApp()
  const memory = useContext(BrowseMemory)
  useLayoutEffect(() => { memory?.set('currentPlan', plan?.id) }, [memory, plan?.id])
  const [tab, show] = useBrowse('tab', arrival?.tab ?? (saved ? 1 : 0))
  const [focusCase, focus] = useBrowse('focusCase', arrival?.caseId)
  const [form, edit] = useState<Form>()
  const [mode, configure] = useState<'create' | 'settings' | 'copy'>()
  const [freezing, freeze] = useState<TestPlan>()
  const editable = canWriteTests(user, project.id)
  const plans = project.testPlans ?? []
  const [listing, list] = useBrowse('listing', !plan && plans.length > 1)
  useLayoutEffect(() => {
    if (plan && !listing && page !== libraryPage && page !== baselinePage) memory?.set('pageLabel', planTabs[tab])
    else memory?.delete('pageLabel')
  }, [memory, page, tab, plan, listing])
  const [target, choose] = useBrowse('target', arrival?.plan ?? (plans.length === 1 ? plans[0].id : undefined))
  const openPlan = (id: number) => visitPlan({ project: project.id, plan: id })
  const progress = planProgress(plan?.cases ?? [])
  const { total, tested, passRate, counts } = progress
  function pick(id: number) {
    if (id !== plan?.id) { select(id); focus(undefined) }
    list(false)
  }
  const createPlan = editable && <button className="btn" onClick={() => configure('create')}><Plus size={16} />新建计划</button>
  const settings = mode && editable && <PlanSettings mode={mode} plan={plan} close={() => configure(undefined)}
    select={(id) => {
      if (page === libraryPage || page === baselinePage) choose(id)
      else if (mode !== 'settings') { pick(id); show(0) }
    }} />
  if (page === libraryPage || page === baselinePage) {
    const selected = plans.find((p) => p.id === target)
    const library = page === libraryPage
    const heading = (showTarget: boolean) =>
      <div className="heading plan-head">
        <h1>{page}</h1><span className="grow" />
        {showTarget && (plans.length ? <label className="plan-target">{library ? '规划到' : '来源计划'}
          <select aria-label="切换测试计划" value={selected?.id ?? ''} onChange={(e) => choose(+e.target.value || undefined)}>
            <option value="">选择计划</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label> : createPlan)}
      </div>
    return <>
      {library ? <TestLibrary plan={selected} initial={arrival?.library} selectPlan={openPlan} heading={heading} /> :
        <>{heading(true)}<TestBaselines plan={selected} initialBaseline={arrival?.baseline} selectPlan={openPlan} /></>}
      {settings}
    </>
  }
  if (!plan || listing) return <>
    <div className="heading plan-head"><h1>测试计划</h1>
      {plans.length > 0 && <select aria-label="切换测试计划" value="" onChange={(e) => pick(+e.target.value)}>
        <option value="" disabled>快速打开计划</option>
        {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>}
      <span className="grow" />{createPlan}</div>
    {plans.length ? <div className="plan-index">
      {plans.map((p) => {
        const { tested, total, counts } = planProgress(p.cases)
        return <button className="flat-row" key={p.id} onClick={() => pick(p.id)}>
          <ClipboardCheck size={17} />
          <strong className="truncate grow" title={p.name}>{p.name}</strong>
          <span>{caseMember(directory, p.details?.owner)} · {p.details?.dueDate ?? '无截止日'}</span>
          <span>已测 {tested}/{total}</span>
          <span>失败 {counts[4]} · 受阻 {counts[3]}</span>
          <ArrowRight size={16} />
        </button>
      })}
    </div> : <div className="empty"><ClipboardCheck />暂无测试计划</div>}
    {settings}
  </>
  const actions = [
    { name: '编辑计划', icon: Pencil, run: () => configure('settings') },
    { name: '复制计划', icon: Copy, run: () => configure('copy') },
  ]
  if (plan.cases.length && (project.libraryAccess ?? 'maintain') === 'maintain')
    actions.push({ name: '从库选用', icon: BookOpen, run: () => visitPlan({ project: project.id, plan: plan.id }, libraryPage) })
  if (!freezeError(plan)) actions.push({ name: '冻结基线', icon: Snowflake, run: () => freeze(plan) })
  return <>
    <div className="heading plan-head">
      <h1>测试计划</h1>
      <select aria-label="切换测试计划" value={plan.id} onChange={(e) => pick(+e.target.value)}>
        {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {editable && <>
        {actions.map(({ name, icon, run }) => <IconButton key={name} className="icon-btn wide-action"
          name={name} icon={icon} onClick={run} />)}
        <Popup name="计划操作" tip="计划操作" className="icon-btn narrow-action" trigger={<Ellipsis size={18} />}>
          {(close) => actions.map(({ name, icon: Icon, run }) => <MenuItem key={name}
            onClick={() => { close(); run() }}><Icon size={16} />{name}</MenuItem>)}
        </Popup>
      </>}
      <span className="grow" />
      <IconButton name="全部计划" icon={ListChecks} onClick={() => list(true)} />
      {createPlan}
    </div>
    <div className="plan-nav">
      {planTabs.map((name, i) => {
        const Icon = [ListChecks, Bug, FileChartColumn][i]
        return <button key={name} aria-pressed={tab === i} onClick={() => changePlanTab(i)}>
          <Icon size={16} />{name}
        </button>
      })}
      <div className="plan-progress">
        {plan.details?.state && <b>{plan.details.state}</b>}
        <span>通过率 {passRate}</span><span>已测 {tested} / {total}</span>
        {counts[4] > 0 && <span className="plan-failed">失败 {counts[4]}</span>}
        <progress value={tested} max={total || 1} />
      </div>
    </div>
    {tab === 0 ? <Runs key={plan.id} plan={plan} issues={issues} edit={edit} create={create}
      arrival={arrival?.plan === plan.id ? arrival : undefined} report={() => changePlanTab(2)}
      focusCase={focusCase} clearFocus={() => focus(undefined)} /> :
      tab === 1 ? children : <PlanReport key={plan.id} plan={plan} issues={issues} progress={progress} />}
    {form && editable && <CaseForm form={form} plan={plan} close={() => edit(undefined)} />}
    {freezing && editable && <FreezeBaseline original={freezing} plan={plan} close={() => freeze(undefined)}
      saved={(id) => visitPlan({ project: project.id, plan: plan.id, baseline: id }, baselinePage)} />}
    {settings}
  </>
}
