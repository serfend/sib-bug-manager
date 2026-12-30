import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Bug, CheckCheck, ChevronDown, CircleCheck, CircleDashed, CirclePause, CircleX, FastForward, ListPlus } from 'lucide-react'
import { caseHistory, caseResults } from '../../../../shared/defect-fields.mjs'
import { canWriteTests, canCreateIssue } from '../../../../shared/permissions.mjs'
import { priorities } from '../../../../shared/workspace.mjs'
import type { CaseRun, CaseStep, LibraryVersion, Member, StepResult, TestCase, TestPlan } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { isProblemResult } from './run-evidence.mjs'
import { StepEvidence } from './step-evidence'
import './run-evidence.css'

const icons = [CircleDashed, CircleCheck, FastForward, CirclePause, CircleX]

export function ResultIcon({ result }: { result: number }) {
  const Icon = icons[result]
  return <Icon size={16} aria-hidden />
}

export function caseMember(directory: Member[], id?: number | null) {
  return id == null ? '未指派' : directory.find((m) => m.id === id)?.name ?? '成员 #' + id
}

export function casePriority(priority?: number | null) {
  return priority == null ? '未设置优先级' : 'P' + priority + ' ' + priorities[priority]
}

function SourceNotes({ source }: { source: LibraryVersion }) {
  return <div className="case-source-notes">
    {source.precondition && <div><b>前置条件：</b>{source.precondition}</div>}
    {source.notes && <div><b>用例备注：</b>{source.notes}</div>}
  </div>
}

function StepInfo({ step, number }: { step: CaseStep; number: number }) {
  return <div className="case-step-info">
    <div><b>步骤 {number}：</b>{step.description}</div>
    <div>预期结果：{step.expected || '未填写'}</div>
  </div>
}

function RunEntry({ run, children }: { run: CaseRun; children?: ReactNode }) {
  const { directory } = useApp()
  return <div className="case-run-entry">
    <strong className={'result-' + run.result}>{run.result ? caseResults[run.result] : '重置为未测'}</strong>
    <span>{caseMember(directory, run.executor)}</span>
    <small>{stamp(run.executed)}</small>
    {run.version != null && <small>v{run.version} · {run.stepResults ? '逐步执行' : run.result ? '整体执行' : '重置'}</small>}
    {run.legacy && <small className="case-legacy">旧版摘要</small>}
    {run.imported && <small className="case-legacy">导入记录</small>}
    {children}
    {run.stepResults && <div className="case-step-history">
      {run.stepResults.map((step, i) => <div key={i}>
        <span>步骤 {i + 1}</span>
        <b className={'result-' + step.result}>{caseResults[step.result]}</b>
        <span>实际结果：{step.actual || '未填写'}</span>
      </div>)}
    </div>}
    {run.note && <div className="case-run-note">{run.note}</div>}
  </div>
}

export function CaseHistory({ code, history, source, createDefect, execution, round }: {
  code: string; history: CaseRun[]; source?: LibraryVersion; createDefect?: (run: number) => void
  execution?: { planId: number; caseId: number }; round?: number
}) {
  const { user, project } = useApp()
  const create = canCreateIssue(user, project, true) ? createDefect : undefined
  const current = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!round) return
    const frame = requestAnimationFrame(() => current.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [round])
  return <section className="case-history" aria-label={code + ' 执行历史'}>
    {source && <details className="case-source-history">
      <summary>计划版本 v{source.version} · {source.steps.length} 步</summary>
      <SourceNotes source={source} />
      {source.steps.map((step, i) => <StepInfo key={i} step={step} number={i + 1} />)}
    </details>}
    {!history.length ? <small>暂无执行记录</small> :
      <ol>{history.map((run, i) => <li key={i} ref={round === i + 1 ? current : undefined}
        aria-current={round === i + 1 ? 'true' : undefined}>
        <RunEntry run={run}>
          {execution && <StepEvidence target={{ ...execution, run: i + 1 }} run={run} />}
          {create && isProblemResult(run.result) && (
            <button type="button" className="link run-defect" onClick={() => create(i + 1)}>
              <Bug size={15} />为第 {i + 1} 条记录新建缺陷
            </button>
          )}
        </RunEntry>
      </li>)}</ol>}
  </section>
}

function StepEditor({ source, steps, update, disabled }: {
  source: LibraryVersion; steps: StepResult[]; update: (steps: StepResult[]) => void; disabled: boolean
}) {
  function edit(index: number, patch: Partial<StepResult>) {
    update(steps.map((step, i) => i === index ? { ...step, ...patch } : step))
  }
  return <div className="case-step-editor">
    <div className="case-step-tools">
      <b>执行步骤 · {steps.filter((step) => step.result).length} / {steps.length}</b>
      <button type="button" className="btn" disabled={disabled}
        onClick={() => update(steps.map((step) => ({ ...step, result: 1 })))}>
        <CheckCheck size={16} />全部通过
      </button>
    </div>
    {source.steps.map((step, i) => <div className="case-step" key={i}>
      <StepInfo step={step} number={i + 1} />
      <div className="case-step-fields">
        <label className="field">实际结果
          <textarea aria-label={'步骤 ' + (i + 1) + ' 实际结果'} rows={2} maxLength={1000}
            value={steps[i].actual} onChange={(e) => edit(i, { actual: e.target.value })} disabled={disabled} />
        </label>
        <label className="field">结论
          <select aria-label={'步骤 ' + (i + 1) + ' 结论'} value={steps[i].result}
            onChange={(e) => edit(i, { result: +e.target.value })} disabled={disabled}>
            {caseResults.map((label, index) => <option key={label} value={index}>{label}</option>)}
          </select>
        </label>
      </div>
    </div>)}
  </div>
}

function overallResult(steps: StepResult[]) {
  const highest = Math.max(0, ...steps.map((step) => step.result))
  if (!highest || (highest === 1 && steps.some((step) => !step.result))) return ''
  return String(highest)
}

export function RecordRun({ item, plan, close, saved, next, initialRev }: {
  item: TestCase; plan: TestPlan; next?: TestCase; initialRev: number
  close: (next?: TestCase) => void; saved: (item: TestCase, result: number) => void
}) {
  const { user, change, directory, project } = useApp()
  const [saving, save] = useSubmission()
  const [planId] = useState(plan.id)
  const [rev, setRev] = useState(initialRev)
  const { source } = item
  const emptySteps = () => source?.steps.map(() => ({ actual: '', result: 0 })) ?? []
  const [steps, setSteps] = useState<StepResult[]>(emptySteps)
  const [byStep, setByStep] = useState(!!source)
  const initial = item.result ? String(item.result) : ''
  const [overall, setOverall] = useState(initial)
  const result = byStep ? overallResult(steps) : overall
  const [note, setNote] = useState('')
  const noteInput = useRef<HTMLTextAreaElement>(null)
  const modified = byStep ? steps.some((step) => !!step.result || !!step.actual) : overall !== initial
  const status = { busy: saving, modified: modified || !!note }
  usePageGuard(status)
  const dismiss = () => { if (canDiscard(status)) close() }
  const latest = plan.id === planId ? plan.cases.find((c) => c.id === item.id) : undefined
  const stale = plan.rev !== rev
  const changedSource = latest && (latest.source?.id !== source?.id || latest.source?.version !== source?.version)
  const readonly = !canWriteTests(user, project.id) || !latest || !!changedSource
  const trimmed = note.trim()
  const tooLong = trimmed.length > 500
  const disabled = readonly || saving || stale || result === '' || tooLong
  const history = caseHistory(latest ?? item)
  const last = history.at(-1)

  function switchMode(next: boolean) {
    if (byStep === next || !canDiscard({ busy: saving, modified })) return
    setSteps(emptySteps())
    setOverall(initial)
    setByStep(next)
  }

  function submit(advance = false) {
    if (disabled) return
    return save(async () => {
      const id = await change({ kind: 'testPlan', action: 'execute', planId, rev, caseId: item.id,
        result: +result, note: trimmed || undefined, ...(byStep && { stepResults: steps }) }, '执行已记录')
      if (id !== undefined && latest) {
        saved(latest, +result)
        close(advance ? next : undefined)
      }
    })
  }

  function addTemplate() {
    const prefix = '测试环境：'
    setNote(prefix + '\n实际结果：\n' + (result === '3' ? '阻塞原因：' : '补充说明：'))
    requestAnimationFrame(() => {
      noteInput.current?.focus()
      noteInput.current?.setSelectionRange(prefix.length, prefix.length)
    })
  }

  return <Modal title="记录执行" close={dismiss} footer={<>
    <button className="btn" disabled={saving} onClick={dismiss}>取消</button>
    {next && <button className="btn run-next" type="button" disabled={disabled}
      title={'下一条未测：' + next.code + ' · ' + next.title} onClick={() => submit(true)}>
      保存并下一条<ArrowRight size={15} />
    </button>}
    <button className="btn primary" type="submit" form="record-run" disabled={disabled}>保存执行</button>
  </>}>
    <form id="record-run" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <div className="case-run-target">
        <div><span>第 {history.length + 1} 轮</span>{(latest ?? item).module || '无模块'}</div>
        <strong>{(source ?? latest ?? item).code} · {(source ?? latest ?? item).title}</strong>
        {source && <small>计划版本 v{source.version} · {source.steps.length} 步</small>}
        {latest && <small>指派人：{caseMember(directory, latest.assignee)} · {casePriority(latest.priority)}
          {' '}· 当前结果：{caseResults[latest.result]}</small>}
        {last?.note && !stale && <details>
          <summary>上轮备注 · {caseMember(directory, last.executor)} · {stamp(last.executed)}</summary>
          <div className="case-run-note">{last.note}</div>
        </details>}
      </div>
      {changedSource ? <div className="warning" role="alert">计划中的用例版本已变更，请关闭后重新记录执行。</div>
        : readonly ? <div className="warning" role="alert">{latest ? '当前角色只读' : '当前计划中已无此用例'}</div>
        : stale && !saving && <div className="warning case-conflict" role="alert">
          计划已更新{last && <>，最新记录：<RunEntry run={last} /></>}
          <button type="button" className="btn" onClick={() => setRev(plan.rev)}>确认最新版本</button>
        </div>}
      {source && <>
        <div className="case-run-mode" role="group" aria-label="执行方式">
          <button type="button" disabled={saving || readonly} autoFocus aria-pressed={byStep}
            onClick={() => switchMode(true)}>逐步执行</button>
          <button type="button" disabled={saving || readonly} aria-pressed={!byStep}
            onClick={() => switchMode(false)}>整体执行</button>
        </div>
        <SourceNotes source={source} />
        {byStep && <StepEditor source={source} steps={steps} update={setSteps} disabled={saving || readonly} />}
      </>}
      {byStep ? <div className="case-step-summary" role="status">
        执行结果：<b>{result ? caseResults[+result] : '步骤未完成'}</b>
      </div> : <div className="field">
        执行结果{overall === '0' && <span className="run-reset" role="status">重置为未测</span>}
        <div className="run-outcomes" role="group" aria-label="快捷结论">
          {[1, 4, 3, 2].map((i) => <button type="button" key={i} disabled={saving || readonly}
            data-outcome={i} aria-pressed={overall === String(i)} onClick={() => setOverall(String(i))}>
            <ResultIcon result={i} />{caseResults[i]}
          </button>)}
          <div className="all-outcomes" title="全部结果（含重置为未测）">
            <ChevronDown size={16} />
            <select aria-label="执行结果" value={overall} disabled={saving || readonly}
              onChange={(e) => setOverall(e.target.value)}>
              <option value="" disabled>选择执行结果</option>
              {caseResults.map((r, i) => <option key={r} value={i}>{i ? r : '重置为未测'}</option>)}
            </select>
          </div>
        </div>
      </div>}
      <div className="field run-note-field">
        <div>
          <label htmlFor="execution-note">执行备注</label>
          <button type="button" className="link" disabled={saving || readonly || !!note} onClick={addTemplate}>
            <ListPlus size={15} />插入模板
          </button>
          <small aria-hidden="true">{trimmed.length} / 500</small>
        </div>
        <textarea id="execution-note" ref={noteInput} rows={4} disabled={saving || readonly} value={note}
          placeholder={result === '3' ? '记录阻塞原因和待解决事项' : result === '4' ?
            '记录异常现象、测试环境和复现条件' : '记录本轮实际结果或补充说明'}
          aria-invalid={tooLong} onChange={(e) => setNote(e.target.value)} />
      </div>
      {tooLong && <div role="alert">执行备注不能超过 500 字</div>}
    </form>
  </Modal>
}
