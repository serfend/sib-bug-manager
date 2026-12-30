import { useState } from 'react'
import { validDate } from '../../../../shared/defect-fields.mjs'
import { canWriteTests } from '../../../../shared/permissions.mjs'
import { versionOrder, versionsFor } from '../../../../shared/project-versions.mjs'
import type { TestPlan, TestPlanDetails } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { MemberPicker } from '../../ui/member-picker'
import { caseMember } from './case-runs'
import './plan-settings.css'

const titles = { create: '新建计划', settings: '计划设置', copy: '复制计划' }
const categories = ['普通测试', '迭代测试', '发布测试'] as const
const states = ['未开始', '进行中', '已完成'] as const
type Mode = keyof typeof titles
type Values = TestPlanDetails & { name: string }

function defaults(plan: TestPlan | undefined, mode: Mode, owner: number): Values {
  const source = mode === 'create' ? undefined : plan
  const original = source?.details
  const name = source?.name ?? ''
  const copy = mode === 'copy'
  return {
    name: copy ? name.slice(0, 253) + ' 副本' : name,
    body: original?.body ?? '',
    category: original?.category ?? '普通测试',
    targetVersion: copy ? null : original?.targetVersion ?? null,
    owner: original?.owner ?? owner,
    startDate: original?.startDate ?? '',
    dueDate: original?.dueDate ?? '',
    actualEnd: copy ? '' : original?.actualEnd ?? '',
    summary: copy ? '' : original?.summary ?? '',
    state: copy ? '未开始' : original?.state ?? (source?.cases.some((c) => c.result) ? '进行中' : '未开始'),
  }
}

function dateError({ startDate, dueDate, actualEnd }: TestPlanDetails) {
  if ([startDate, dueDate, actualEnd].some((value) => value && !validDate(value))) return '计划日期无效'
  if (startDate && dueDate && startDate > dueDate) return '计划结束日期不能早于开始日期'
  if (startDate && actualEnd && startDate > actualEnd) return '实际结束日期不能早于开始日期'
  return ''
}

function changesOnly(values: Partial<Values>, base: Values) {
  const edits = { ...values }
  for (const key of Object.keys(edits) as (keyof Values)[]) {
    if (edits[key] === base[key]) delete edits[key]
  }
  return edits
}

export function PlanSettings({ plan, mode, close, select, review = false }: {
  plan?: TestPlan; mode: Mode; close: () => void; select: (id: number) => void; review?: boolean
}) {
  const { project, user, members, directory, change } = useApp()
  const [saving, save] = useSubmission()
  const [projectId] = useState(project.id)
  const [base, setBase] = useState(plan)
  const [edits, setEdits] = useState<Partial<Values>>({})
  const initial = defaults(base, mode, user.id)
  const catalog = versionsFor(project.versionCatalog)
  const versions = catalog.items
  const { name, ...details } = { ...initial, ...edits }
  const { category, targetVersion, owner, state, startDate, dueDate, actualEnd, summary, body = '' } = details
  const copy = mode === 'copy'
  const switched = project.id !== projectId || (mode !== 'create' && (!plan || plan.id !== base?.id))
  const stale = mode !== 'create' && plan?.rev !== base?.rev
  const readonly = switched || !canWriteTests(user, project.id)
  const collaborators = members.filter((m) => canWriteTests(m, project.id))
  const unavailable = !collaborators.some((m) => m.id === owner)
  const duplicate = project.testPlans?.some((p) =>
    (mode !== 'settings' || p.id !== base?.id) && p.name === name.trim())
  const error = dateError(details) || (duplicate ? '计划名称已存在' : '') ||
    (targetVersion != null && targetVersion !== initial.targetVersion && versions[targetVersion]?.archived
      ? '目标版本已归档，请重新选择' : '') ||
    (unavailable ? '负责人需要该项目的协作权限' : '')
  const modified = Object.keys(edits).length > 0
  const status = { busy: saving, modified }
  usePageGuard(status)
  const dismiss = () => { if (canDiscard(status)) close() }
  const disabled = saving || readonly || stale || !name.trim() || !!error ||
    (mode === 'settings' && !!base?.details && !modified)

  function edit(patch: Partial<Values>) {
    setEdits(changesOnly({ ...edits, ...patch }, initial))
  }

  function acceptRevision(latest: TestPlan) {
    setBase(latest)
    setEdits(changesOnly(edits, defaults(latest, mode, user.id)))
  }

  function submit() {
    if (disabled) return
    return save(async () => {
      const id = await change(mode === 'create'
        ? { kind: 'testPlan', action: mode, name, details }
        : { kind: 'testPlan', action: mode, planId: base!.id, rev: base!.rev, name, details },
        copy ? '计划已复制' : '计划已保存')
      if (id === undefined) return
      close()
      if (mode !== 'settings') select(id)
    })
  }

  return <Modal title={titles[mode]} close={dismiss} footer={<>
    <button className="btn" disabled={saving} onClick={dismiss}>取消</button>
    <button className="btn primary" type="submit" form="plan-settings" disabled={disabled}>保存</button>
  </>}>
    <form id="plan-settings" onSubmit={(e) => { e.preventDefault(); submit() }}>
      {readonly ? <div className="warning" role="alert">{switched ? '当前项目或计划已切换' : '当前角色只读'}</div>
        : stale && plan && !saving && <div className="warning" role="alert">
          计划已更新，当前有 {plan.cases.length} 个用例
          {review ? <PlanSummary plan={plan} /> : <div className="case-run-note">{plan.name} · {plan.details?.body}</div>}
          <button type="button" className="btn" onClick={() => acceptRevision(plan)}>确认最新版本</button>
        </div>}
      <fieldset disabled={saving || readonly}>
        {copy && base && <div className="plan-copy-source">来源：{base.name} · {base.cases.length} 个用例</div>}
        <label className="field">计划名称
          <input required maxLength={256} value={name} onChange={(e) => edit({ name: e.target.value })} />
        </label>
        <div className="plan-settings-grid">
          <label className="field">计划分类
            <select aria-label="计划分类" value={category}
              onChange={(e) => edit({ category: e.target.value as Values['category'] })}>
              {categories.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label className="field">负责人
            <MemberPicker name="负责人" options={collaborators} value={owner} disabled={saving || readonly}
              unavailable={caseMember(directory, owner) + '（不可指派）'} onChange={(owner) => edit({ owner })} />
          </label>
          <label className="field">开始日期
            <input type="date" value={startDate} onChange={(e) => edit({ startDate: e.target.value })} />
          </label>
          <label className="field">计划结束日期
            <input type="date" value={dueDate} min={startDate || undefined}
              onChange={(e) => edit({ dueDate: e.target.value })} />
          </label>
          {review && <label className="field">计划状态
            <select aria-label="计划状态" value={state}
              onChange={(e) => edit({ state: e.target.value as Values['state'] })}>
              {states.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>}
          {review && <label className="field">实际结束日期
            <input type="date" value={actualEnd} min={startDate || undefined}
              onChange={(e) => edit({ actualEnd: e.target.value })} />
          </label>}
          <label className="field">目标版本
            <select aria-label="目标版本" value={targetVersion ?? ''}
              onChange={(e) => edit({ targetVersion: e.target.value === '' ? null : +e.target.value })}>
              <option value="">未绑定</option>
              {targetVersion != null && !versions[targetVersion] &&
                <option disabled value={targetVersion}>版本不可用</option>}
              {versionOrder(catalog).map((id) => {
                const { name, archived } = versions[id]
                if (archived && targetVersion !== id && initial.targetVersion !== id) return null
                return <option key={id} value={id} disabled={archived && initial.targetVersion !== id}>
                  {name}{archived && '（已归档）'}
                </option>
              })}
            </select>
          </label>
        </div>
        {!review && <label className="field">计划正文
          <small aria-hidden="true">{body.length} / 12000</small>
          <textarea aria-label="计划正文" rows={7} maxLength={12000} value={body}
            placeholder="测试目标、范围、环境与验收标准" onChange={(e) => edit({ body: e.target.value })} />
        </label>}
        {review && <label className="field">测试总结
          <small aria-hidden="true">{summary.length} / 2000</small>
          <textarea aria-label="测试总结" rows={4} maxLength={2000} value={summary}
            onChange={(e) => edit({ summary: e.target.value })} />
        </label>}
      </fieldset>
      {error && !readonly && <div role="alert" className="plan-settings-error">{error}</div>}
    </form>
  </Modal>
}

export function PlanSummary({ plan }: { plan: TestPlan }) {
  const { project, directory } = useApp()
  const { details } = plan
  return <section aria-label="计划信息" className="plan-summary">
    <dl>
      <div><dt>项目</dt><dd>{project.name}</dd></div>
      <div><dt>计划名称</dt><dd>{plan.name}</dd></div>
      <div><dt>目标版本</dt><dd>{details?.targetVersion == null ? '未绑定' :
        versionsFor(project.versionCatalog).items[details.targetVersion]?.name ?? '版本不可用'}</dd></div>
      {details && <>
        <div><dt>计划分类</dt><dd>{details.category}</dd></div>
        <div><dt>负责人</dt><dd>{caseMember(directory, details.owner)}</dd></div>
        <div><dt>计划状态</dt><dd>{details.state}</dd></div>
        <div><dt>开始日期</dt><dd>{details.startDate || '未设置'}</dd></div>
        <div><dt>计划结束日期</dt><dd>{details.dueDate || '未设置'}</dd></div>
        <div><dt>实际结束日期</dt><dd>{details.actualEnd || '未设置'}</dd></div>
        <div className="plan-summary-text"><dt>测试总结</dt><dd>{details.summary || '暂无总结'}</dd></div>
      </>}
    </dl>
  </section>
}
