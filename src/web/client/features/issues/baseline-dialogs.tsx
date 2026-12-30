import { useLayoutEffect, useRef, useState } from 'react'
import { canWriteTests } from '../../../../shared/permissions.mjs'
import type { CaseDecision, LibraryVersion, TestBaseline, TestPlan } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { memberName, VersionFields } from './library-versions'
import { freezeError, reviewProgress } from './baseline-rules'

type Actions = { close: () => void; saved: (id: number) => void }

function useBaselineDialog(close: () => void, modified: boolean) {
  const [saving, save] = useSubmission()
  const status = { busy: saving, modified }
  usePageGuard(status)
  const dismiss = () => { if (canDiscard(status)) close() }
  return { saving, save, dismiss }
}

export function FreezeBaseline({ original, plan, close, saved }: Actions & { original: TestPlan; plan?: TestPlan }) {
  const { user, members, directory, project, change } = useApp()
  const [base, setBase] = useState(original)
  const [name, setName] = useState('')
  const [description, describe] = useState('')
  const [reviewer, assign] = useState(user.id)
  const { saving, save, dismiss } = useBaselineDialog(close, !!name || !!description || reviewer !== user.id)
  const collaborators = members.filter((m) => canWriteTests(m, project.id))
  const unavailable = !collaborators.some((m) => m.id === reviewer)
  const switched = plan?.id !== base.id
  const stale = switched || plan?.rev !== base.rev
  const readonly = !canWriteTests(user, project.id)
  const error = readonly ? '当前角色只读' : switched ? '当前计划已切换' : freezeError(plan) ||
    (unavailable ? '评审人需要当前项目的协作权限' : '') ||
    (project.baselines?.some((b) => b.name === name.trim()) ? '基线名称已存在' : '')
  const disabled = saving || stale || !!error || !name.trim()

  function submit() {
    if (disabled) return
    return save(async () => {
      const id = await change({ kind: 'baseline', action: 'freeze', planId: base.id, rev: base.rev,
        name: name.trim(), description: description.trim(), reviewer }, '基线已冻结')
      if (id !== undefined) saved(id)
    })
  }

  return <Modal title="冻结基线" close={dismiss} footer={<>
    <button className="btn" disabled={saving} onClick={dismiss}>取消</button>
    <button className="btn primary" type="submit" form="baseline-freeze" disabled={disabled}>确认冻结</button>
  </>}>
    <form id="baseline-freeze" className="baseline-form" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <div className="baseline-source">来源计划：{base.name}</div>
      <details className="baseline-preview">
        <summary>冻结版本 · {base.cases.length} 个库用例</summary>
        <div>{base.cases.map((c) => <div key={c.id}>{c.code} · v{c.source?.version} · {c.title}</div>)}</div>
      </details>
      {stale && !switched && plan && !saving && !readonly && <div className="warning" role="alert">
        计划已更新：{plan.name} · {plan.cases.length} 个用例
        {!freezeError(plan) && <button className="btn" type="button" onClick={() => setBase(plan)}>确认最新版本</button>}
      </div>}
      <label className="field">基线名称
        <input required maxLength={128} disabled={saving || readonly} value={name}
          onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">评审人
        <select aria-label="评审人" disabled={saving || readonly} value={reviewer}
          onChange={(e) => assign(+e.target.value)}>
          {unavailable && <option value={reviewer} disabled>{memberName(directory, reviewer)}（不可指派）</option>}
          {collaborators.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <label className="field">基线说明
        <textarea value={description} rows={3} maxLength={1000} disabled={saving || readonly}
          onChange={(e) => describe(e.target.value)} />
      </label>
      {error && <div className="warning" role="alert">{error}</div>}
    </form>
  </Modal>
}

export function ReviewCase({ baseline, item, close }: {
  baseline: TestBaseline; item: LibraryVersion; close: () => void
}) {
  const { project, user, directory, change } = useApp()
  const [rev, setRev] = useState(baseline.rev)
  const [result, choose] = useState<CaseDecision['result']>()
  const [comment, write] = useState('')
  const { saving, save, dismiss } = useBaselineDialog(close, !!result || !!comment)
  const latest = project.baselines?.find((b) => b.id === baseline.id)
  const decision = latest?.decisions.find((d) => d.sourceId === item.id)
  const canReview = latest && canWriteTests(user, project.id) && user.id === latest.reviewer &&
    latest.completed == null && !decision
  const stale = latest?.rev !== rev
  const missing = result === '驳回' && !comment.trim()
  const disabled = saving || !canReview || stale || !result || missing
  // Start at the snapshot, not the first editable field below a long step list.
  const start = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => start.current?.focus({ preventScroll: true }), [])

  function submit() {
    if (disabled || !result) return
    return save(async () => {
      const id = await change({ kind: 'baseline', action: 'decide', baselineId: baseline.id,
        rev, sourceId: item.id, result, comment: comment.trim() }, '已提交评审')
      if (id !== undefined) close()
    })
  }

  return <Modal title={canReview ? '评审用例' : '冻结版本'} close={dismiss} footer={<>
    <button className="btn" disabled={saving} onClick={dismiss}>{canReview ? '取消' : '返回'}</button>
    {canReview && <button type="submit" className="btn primary" form="baseline-review"
      disabled={disabled}>提交评审</button>}
  </>}>
    <div className="library-versions">
      <div ref={start} tabIndex={-1}><strong>{item.code} · v{item.version}</strong></div>
      <small>发布人：{memberName(directory, item.author)} · {stamp(item.updated)}</small>
      {decision && <div className="baseline-decision">
        <b data-status={decision.result}>{decision.result}</b> · {memberName(directory, decision.user)} · {stamp(decision.time)}
        {decision.comment && <div className="baseline-comment">{decision.comment}</div>}
      </div>}
      <VersionFields item={item} />
    </div>
    {stale && !saving && <div className="warning baseline-form" role="alert">
      {decision ? '此用例已有评审结论' : '基线已更新'}
      {canReview && <button type="button" className="btn" onClick={() => setRev(latest.rev)}>确认最新版本</button>}
    </div>}
    {!canReview && !saving && (result || comment) && <div className="baseline-decision">
      <b>未提交的评审草稿</b>{result && ' · ' + result}
      {comment && <div className="baseline-comment">{comment}</div>}
    </div>}
    {canReview && <form id="baseline-review" className="baseline-form" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <fieldset disabled={saving}>
        <legend>评审结论</legend>
        {(['通过', '驳回'] as const).map((value) => <label key={value}>
          <input type="radio" name="decision" value={value} checked={result === value}
            onChange={() => choose(value)} />{value}
        </label>)}
      </fieldset>
      <label className="field">评审意见
        <textarea rows={3} maxLength={1000} required={result === '驳回'} value={comment} disabled={saving}
          onChange={(e) => write(e.target.value)} />
      </label>
      {missing && <div className="warning" role="alert">驳回时必须填写评审意见</div>}
    </form>}
  </Modal>
}

export function BaselineAction({ baseline, action, close, saved }: Actions & {
  baseline: TestBaseline; action: 'complete' | 'plan'
}) {
  const { user, project, change } = useApp()
  const { approved, completed, ready, total, passed, rejected } = reviewProgress(baseline)
  const planning = action === 'plan'
  const initial = baseline.name + ' 回归'
  const [name, setName] = useState(initial)
  const { saving, save, dismiss } = useBaselineDialog(close, planning && name !== initial)
  const latest = project.baselines?.find((b) => b.id === baseline.id)
  const stale = latest?.rev !== baseline.rev
  const allowed = canWriteTests(user, project.id) &&
    (planning ? approved : ready && !completed && user.id === baseline.reviewer)
  const duplicate = planning && project.testPlans?.some((p) => p.name === name.trim())
  const disabled = saving || stale || !allowed || duplicate || (planning && !name.trim())
  function submit() {
    if (disabled) return
    return save(async () => {
      const target = { baselineId: baseline.id, rev: baseline.rev }
      const id = await change(action === 'plan'
        ? { kind: 'baseline', action, ...target, name: name.trim() }
        : { kind: 'baseline', action, ...target }, planning ? '计划已生成' : '评审已完成')
      if (id !== undefined) saved(id)
    })
  }
  return <Modal small title={planning ? '生成新计划' : '完成评审'} close={dismiss} footer={<>
    <button className="btn" disabled={saving} onClick={dismiss}>取消</button>
    <button type="submit" form="baseline-action" className="btn primary" disabled={disabled}>
      {planning ? '确认生成' : '确认完成'}
    </button>
  </>}>
    <form id="baseline-action" className="baseline-form" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <strong>{baseline.name}</strong>
      <div className="baseline-progress">
        <span>{total} 个用例</span><span data-status="通过">通过 {passed}</span><span data-status="驳回">驳回 {rejected}</span>
      </div>
      {planning && <label className="field">计划名称
        <input required maxLength={256} disabled={saving || stale || !allowed}
          value={name} onChange={(e) => setName(e.target.value)} />
      </label>}
      {duplicate && <div className="warning" role="alert">计划名称已存在</div>}
      {!saving && (stale || !allowed) && <div className="warning" role="alert">
        {stale ? '基线已更新，请重新核对后提交' : '当前无权执行此操作'}
      </div>}
    </form>
  </Modal>
}
