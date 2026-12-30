import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, BookOpen, Bug, ClipboardCheck, ClipboardPenLine, Ellipsis, FileChartColumn, FileText, Funnel, History, Link2, ListChecks, MessageSquareText, Pencil, Plus, UserRound, X } from 'lucide-react'
import { BrowseMemory, useBrowse } from '../../core/journey'
import { baselinePage, libraryPage, pages, reviewPage } from '../../core/navigation'
import { isProblemResult } from './run-evidence.mjs'
import { caseHistory, caseResults, testLinksOf } from '../../../../shared/defect-fields.mjs'
import { canCreateIssue, canWriteTests, issueScope } from '../../../../shared/permissions.mjs'
import { issueKey, priorities } from '../../../../shared/workspace.mjs'
import { planProgress } from './plan-metrics.mjs'
import { PlanReport } from './plan-report'
import { ExecutionProgress, PlanMeta, PlanState, ReviewGroup, ReviewPicker } from './plan-overview'
import { PlanDocument } from './plan-document'
import { ExecutionLog } from './execution-log'
import { TestLibrary } from './test-library'
import { TestBaselines } from './baselines'
import { TestDataTools } from './test-data'
import { FreezeBaseline } from './baseline-dialogs'
import { PlanSettings } from './plan-settings'
import { CaseDefects } from './case-defects'
import { BulkCases } from './bulk-cases'
import { executionData, executionModules, matchesModule } from './execution-columns.mjs'
import { CaseResultSelect, ExecutionTable } from './execution-table'
import { ExecutionToolbar, initialExecutionView, type ExecutionDisplay } from './execution-toolbar'
import type { CaseFields, TestLink, TestCase, TestPlan } from '../../../../shared/workspace-types'
import { useApp, type Issue } from '../../core/workspace'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import { MemberPicker, memberOptions } from '../../ui/member-picker'
import { Avatar } from '../../ui/people'
import { SearchForm, SearchInput } from '../../ui/search-form'
import type { PlanArrival } from '../../core/navigation'
import { CaseHistory, RecordRun, caseMember, casePriority } from './case-runs'
import './case-runs.css'

type Form = { type: '添加用例' | '编辑用例'; item?: TestCase }
type Create = (link: TestLink) => void
const planTabs = ['执行用例', '关联缺陷', '计划报告', '执行记录']

function nextCaseCode(code: string, cases: TestCase[]) {
  const suffix = code.match(/\d+$/)?.[0]
  if (!suffix) return ''
  const prefix = code.slice(0, -suffix.length)
  const used = new Set(cases.map((item) => item.code.toLowerCase()))
  let number = BigInt(suffix)
  let next
  do {
    next = prefix + String(++number).padStart(suffix.length, '0')
  } while (used.has(next.toLowerCase()))
  return next.length <= 40 ? next : ''
}

function CaseForm({ form, plan, close }: {
  form: Form; plan: TestPlan; close: () => void
}) {
  const { change, members, directory, project } = useApp()
  const [saving, save] = useSubmission()
  const [base, setBase] = useState(form.item)
  const [preset, setPreset] = useState<CaseFields>()
  const initial = base ?? preset
  const codeInput = useRef<HTMLInputElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState(base?.title ?? '')
  const [code, setCode] = useState(base?.code ?? '')
  const [module, setModule] = useState(base?.module ?? '')
  const [assignee, setAssignee] = useState(base?.assignee ?? null)
  const [priority, setPriority] = useState(base?.priority ?? null)
  const [planId] = useState(plan.id)
  const [rev, setRev] = useState(plan.rev)
  const collaborators = members.filter((m) => canWriteTests(m, project.id))
  const unavailable = assignee !== null && !collaborators.some((m) => m.id === assignee)
  const reassigned = assignee !== (initial?.assignee ?? null)
  const reprioritized = priority !== (initial?.priority ?? null)
  const status = { busy: saving, modified: title !== (initial?.title ?? '') || code !== (initial?.code ?? '') ||
    module !== (initial?.module ?? '') || reassigned || reprioritized }
  usePageGuard(status)
  const switched = planId !== plan.id
  const latest = !switched && base && plan.cases.find((item) => item.id === base.id)
  const stale = switched || rev !== plan.rev || (base && !latest)
  const dismiss = () => { if (canDiscard(status)) close() }
  const duplicate = plan.cases.some((item) => item.id !== base?.id && item.code.toLowerCase() === code.trim().toLowerCase())
  const disabled = stale || saving || duplicate || !title.trim() || !code.trim() || !status.modified ||
    ((!base || reassigned) && unavailable)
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
  function submit(another = false) {
    if (disabled) return
    return save(async () => {
      const id = await change({ kind: 'testPlan', action: 'saveCase', planId, rev, caseId: base?.id,
        fields: { code, title, module,
          assignee: !base || reassigned ? assignee : undefined, priority: !base || reprioritized ? priority : undefined } },
      '用例已保存')
      if (id === undefined) return
      if (!another) return close()
      const next = nextCaseCode(code.trim(), plan.cases)
      setPreset({ title: '', code: next, module, assignee, priority })
      setTitle('')
      setCode(next)
      setRev(rev + 1)
      requestAnimationFrame(() => (next ? titleInput : codeInput).current?.focus())
    })
  }
  return (
    <Modal small title={form.type} close={dismiss} footer={<>
      <button className="btn" disabled={saving} onClick={dismiss}>取消</button>
      {!base && <button className="btn run-next" disabled={disabled} onClick={() => submit(true)}>
        保存并继续添加<Plus size={15} /></button>}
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
          ref={codeInput} required autoFocus={!base} aria-invalid={duplicate} placeholder="例如 TC-001"
          value={code} onChange={(e) => setCode(e.target.value)} /></label>
        {duplicate && <div role="alert" className="case-code-error">计划中已有相同的用例编号</div>}
        <label className="field">用例标题
          <input ref={titleInput} required disabled={saving} readOnly={!!base?.source} maxLength={base?.source ? 256 : 120}
            value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">用例模块<input disabled={saving} readOnly={!!base?.source} maxLength={base?.source ? 128 : 64}
          list="plan-modules" value={module} onChange={(e) => setModule(e.target.value)} /></label>
        <datalist id="plan-modules">{executionModules(plan.cases).map((name) => <option key={name} value={name} />)}</datalist>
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

function Runs({ plan, issues, edit, create, focusCase, clearFocus, arrival, report, progress }: {
  plan: TestPlan; issues: Issue[]; edit: (form: Form) => void; create: Create
  progress: ReturnType<typeof planProgress>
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
  const [draft, setDraft] = useState<{ item: TestCase; rev: number }>()
  const recording = draft?.item
  const record = (item: TestCase) => setDraft({ item, rev: plan.rev })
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
  const pending = cases.find((item) => !item.result)
  const current = recording ? cases.findIndex((item) => item.id === recording.id) : -1
  const following = recording && (cases.find((item, i) => i > current && !item.result) ??
    cases.find((item, i) => i < current && !item.result))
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
  function reset() {
    setSelection(undefined)
    search('')
    filter('')
    choose('')
    setAssignee('')
    setPriority('')
    setChildren(false)
    display.update({ sort: '', asc: true })
    clearFocus()
  }
  if (!plan.cases.length) return <section className="runs" aria-label="执行用例">
    <div className="empty plan-empty">
      <ListChecks />暂无用例
      {editable && <div>
        {(project.libraryAccess ?? 'maintain') === 'maintain' &&
          <button className="btn" onClick={() => visitPlan({ project: project.id, plan: plan.id }, libraryPage)}>
            <BookOpen size={16} />从库选用</button>}
        <button className="btn primary" onClick={() => edit({ type: '添加用例' })}><Plus size={16} />添加用例</button>
      </div>}
    </div>
  </section>
  return (
    <section aria-label="执行用例" className={'runs' + (more ? ' show-tools' : '')}>
      <ExecutionProgress progress={progress} result={result} disabled={busy}
        filter={(value) => { setSelection(undefined); filter(value) }}
        start={editable && pending && !receipt ? () => record(pending) : undefined} />
      {focusCase && <div className="focused-case">
        <span>定位用例 · {focused ? focused.code : '用例不可用'}</span>
        <button className="link" onClick={reset}>查看全部用例</button>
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
      <SearchForm className="plan-tools case-tools compact" label="执行用例筛选" onReset={reset} disabled={busy}
        extra={<>
          <span className="grow" />
          {editable && <button className={'btn add-case' + (pending ? '' : ' primary')} disabled={busy} onClick={() => edit({ type: '添加用例' })}>
            <Plus size={16} />添加用例
          </button>}
        </>} onChangeCapture={(e) => {
        if (e.currentTarget.contains(e.target)) setSelection(undefined)
      }}>
        <SearchInput className="plan-search" placeholder="搜索用例编号或标题" value={q} onChange={search} />
        <button className="btn run-filters" aria-expanded={more} onClick={() => toggle(!more)}>
          <Funnel size={15} />筛选{activeCount ? ' ' + activeCount : ''}</button>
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
      </SearchForm>
      <div className="run-options">
      {editable && cases.length > 0 && <div className={'case-bulk-tools' + (picked.length ? ' picked' : '')}>
        <label>
          <input type="checkbox" aria-label="全选当前筛选用例" disabled={busy}
            checked={picked.length === cases.length}
            ref={(box) => { if (box) box.indeterminate = picked.length > 0 && picked.length < cases.length }}
            onChange={(e) => setSelection(e.target.checked
              ? { rev: plan.rev, ids: new Set(cases.map((item) => item.id)) } : undefined)} />
          全选
        </label>
        <span aria-live="polite">{picked.length ? '已选 ' + picked.length + ' / ' + cases.length : cases.length + ' 个用例'}</span>
        {!!picked.length && <button className="link" disabled={busy}
          onClick={() => setSelection(undefined)}>取消选择</button>}
        {!!picked.length && <button className="btn" disabled={busy}
          onClick={() => setBatch({ rev: plan.rev, targets: picked })}>
          <ListChecks size={16} />批量操作
        </button>}
      </div>}
      <div className="run-display">
        {assignees.has(user.id) && <button className="mine-cases" aria-pressed={assignee === String(user.id)} onClick={() => {
          setSelection(undefined); setAssignee(assignee === String(user.id) ? '' : String(user.id))
        }}><UserRound size={14} />指派给我</button>}
        <ExecutionToolbar {...display} includeChildren={includeChildren} changeChildren={(value) => {
          setChildren(value)
          setSelection(undefined)
        }} />
      </div>
      </div>
      {!cases.length && <div className="empty"><ListChecks />无匹配用例
        <button className="link" onClick={reset}>清空用例筛选</button>
      </div>}
      {view.table && cases.length > 0 ? <ExecutionTable {...display} rows={cases} data={data} planId={plan.id}
        editable={editable} issueWriter={issueWriter} busy={busy} selected={selected} toggleCase={toggleCase} execute={execute}
        record={record} link={link} edit={(item) => edit({ type: '编辑用例', item })}
        create={(item, run) => create({ planId: plan.id, caseId: item.id, ...(run && { run }) })} /> : cases.map((item) => {
        const key = plan.id + ':' + item.id
        const history = caseHistory(item)
        const note = item.result ? history.at(-1)?.note : undefined
        const owner = caseMember(directory, item.assignee)
        return <article className="plan-case" key={key}>
          <div className={'case-identity' + (editable ? ' case-bulk-choice' : '')}>
            {editable && <input type="checkbox" aria-label={'选择用例 ' + item.code}
              disabled={busy} checked={selected.has(item.id)}
              onChange={(e) => toggleCase(item.id, e.target.checked)} />}
            <h3>{item.priority != null && <span className={'case-rank case-priority-' + item.priority}
              title={casePriority(item.priority)}>P{item.priority}</span>}{item.title}</h3>
            <small>{item.code}{item.source && ' · v' + item.source.version} · {item.module || '无模块'} ·{' '}
              <button className="link" aria-label={'关联缺陷 ' + item.code} onClick={() => link(item.id)}>
                {counts.get(item.id) ?? 0} 个缺陷
              </button>
            </small>
          </div>
          <div className="plan-person" title={'指派人：' + owner}>
            {item.assignee ? <Avatar member={directory.find((m) => m.id === item.assignee)} size={23} /> :
              <UserRound size={16} />}
            <span className="truncate">{owner}</span>
          </div>
          <div className="case-people">
            {note && <button className="case-note-preview" title={note} onClick={() => expand(expanded === key ? '' : key)}>
              <MessageSquareText size={14} /><span className="truncate">{note}</span>
            </button>}
            {item.executed != null && <small>
              {caseMember(directory, item.executor)} · {stamp(item.executed)}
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
            round={arrival?.caseId === item.id ? arrival.run : undefined}
            execution={{ planId: plan.id, caseId: item.id }}
            createDefect={issueWriter && !busy ? (run) => create({ planId: plan.id, caseId: item.id, run }) : undefined} />}
        </article>
      })}
      {draft && <RecordRun key={draft.item.id} item={draft.item} initialRev={draft.rev} plan={plan} saved={saved}
        next={following} close={(next) => setDraft(next && { item: next, rev: plan.rev + 1 })} />}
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
  const { user, project, visitPlan, changePlanTab } = useApp()
  const memory = useContext(BrowseMemory)
  useLayoutEffect(() => { memory?.set('currentPlan', plan?.id) }, [memory, plan?.id])
  const [tab, show] = useBrowse('tab', arrival?.tab ?? (saved ? 1 : 0))
  const [focusCase, focus] = useBrowse('focusCase', arrival?.caseId)
  const [form, edit] = useState<Form>()
  const [mode, configure] = useState<'create' | 'settings' | 'copy'>()
  const [freezing, freeze] = useState<TestPlan>()
  const editable = canWriteTests(user, project.id)
  const plans = project.testPlans ?? []
  const review = page === reviewPage
  const [reviewing] = useBrowse('reviewing', !!arrival?.plan || saved)
  useLayoutEffect(() => {
    if (review) memory?.set('pageLabel', plan && reviewing ? planTabs[tab] : '选择计划')
    else memory?.delete('pageLabel')
  }, [memory, review, tab, plan, reviewing])
  const [target, choose] = useBrowse('target', arrival?.plan ?? (plans.length === 1 ? plans[0].id : undefined))
  const openPlan = (id: number) => visitPlan({ project: project.id, plan: id }, pages[5])
  function pick(id: number) {
    if (id !== plan?.id) { select(id); focus(undefined) }
  }
  const createPlan = editable && <button className={'btn' + (!plan ? ' primary' : '')}
    onClick={() => configure('create')}><Plus size={16} />新建计划</button>
  const settings = mode && editable && <PlanSettings mode={mode} plan={plan} review={review} close={() => configure(undefined)}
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
      {library ? <TestLibrary plan={selected} initial={arrival?.library} selectPlan={openPlan} choosePlan={choose} heading={heading} /> :
        <>{heading(true)}<TestBaselines plan={selected} initialBaseline={arrival?.baseline} selectPlan={openPlan} choosePlan={choose} /></>}
      {settings}
    </>
  }
  const dataTools = (exampleOnly = false) => <TestDataTools scope={{ module: 'plans', current: plan }}
    writable={editable} exampleOnly={exampleOnly} empty={!plans.length}
    saved={({ planId }) => { if (planId) { pick(planId); show(0) } }} />
  if (review && (!reviewing || !plan)) return <ReviewPicker plans={plans} initial={arrival?.reviewIds} />
  if (!plan) return <>
    <div className="heading plan-head"><h1>测试计划</h1><span className="grow" />{dataTools()}{createPlan}</div>
    <div className="empty"><ClipboardCheck />暂无测试计划{dataTools(true)}</div>
    {settings}
  </>
  const caseForm = form && editable && <CaseForm form={form} plan={plan} close={() => edit(undefined)} />
  if (!review) return <>
    <PlanDocument plans={plans} plan={plan} pick={pick} tools={dataTools()} create={createPlan} configure={configure}
      freeze={() => freeze(plan)} edit={(item) => edit({ type: item ? '编辑用例' : '添加用例', item })} />
    {caseForm}
    {freezing && editable && <FreezeBaseline original={freezing} plan={plan} close={() => freeze(undefined)}
      saved={(id) => visitPlan({ project: project.id, plan: plan.id, baseline: id }, baselinePage)} />}
    {settings}
  </>
  const progress = planProgress(plan.cases)
  const { total, tested, passRate, counts } = progress
  const ids = new Set(arrival?.reviewIds)
  const group = ids.size > 1 && ids.has(plan.id) ? plans.filter(p => ids.has(p.id)) : [plan]
  return <>
    <div className="heading plan-head plan-detail-head review-head">
      <h1>测试评审</h1>
      <select aria-label="切换测试计划" value={plan.id} onChange={(e) => pick(+e.target.value)}>
        {(group.length > 1 ? group : plans).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <PlanState plan={plan} />
      {editable && <IconButton name="编辑计划" icon={Pencil} onClick={() => configure('settings')} />}
      <span className="grow" />
      <IconButton name="查看计划文档" icon={FileText} onClick={() => openPlan(plan.id)} />
      <button className="btn" onClick={() => visitPlan({ project: project.id, reviewIds: group.map(p => p.id) })}>
        <ListChecks size={16} />调整计划</button>
    </div>
    {group.length > 1 ? <ReviewGroup plans={group} current={plan.id} pick={pick} /> : <PlanMeta plan={plan} />}
    <div className="plan-nav">
      {[0, 3, 1, 2].map((i) => {
        const name = planTabs[i]
        const Icon = [ListChecks, Bug, FileChartColumn, History][i]
        return <button key={name} aria-pressed={tab === i} onClick={() => changePlanTab(i)}>
          <Icon size={16} />{name}
        </button>
      })}
      {tab !== 0 && <div className="plan-progress">
        <span>通过率 {passRate}</span><span>本计划已测 {tested} / {total}</span>
        {counts[4] > 0 && <span className="plan-failed">失败 {counts[4]}</span>}
      </div>}
    </div>
    {tab === 0 ? <Runs key={plan.id} plan={plan} progress={progress} issues={issues} edit={edit} create={create}
      arrival={arrival?.plan === plan.id ? arrival : undefined} report={() => changePlanTab(2)}
      focusCase={focusCase} clearFocus={() => focus(undefined)} /> :
      tab === 1 ? children : tab === 3 ? <ExecutionLog key={plan.id} plan={plan} issues={issues} /> :
      <PlanReport key={plan.id} plan={plan} issues={issues} progress={progress} />}
    {caseForm}
    {settings}
  </>
}
