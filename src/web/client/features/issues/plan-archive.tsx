import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Archive, CheckCircle2, ChevronDown, CopyPlus, FileText, LockKeyhole, Plus } from 'lucide-react'
import { hasSubmittedPlan, planFields } from '../../../../shared/verification-plan.mjs'
import { productModelsFor, productModelText } from '../../../../shared/product-model.mjs'
import { canChange, canManageProductModels } from '../../../../shared/permissions.mjs'
import { acceptanceState, issueKey } from '../../../../shared/workspace.mjs'
import type { ArchivedPlan, PlanFields } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission, type DraftStatus } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { useApp, type Activity, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { PlanModelField, ProductModelManagement } from './product-model-management'
import type { useIssueAttachments } from './attachments'
import { PlanAttachments, PlanEvidence, usePlanEvidence } from './plan-evidence'
import { PlanInputs } from './plan-fields'
import { FaultManagement } from './fault-management'

const documentFields = [planFields[0], { key: 'productModel', label: '产品型号' } as const, ...planFields.slice(1)]
const requiredFields = planFields.filter((field) => field.required)

type PlanEvent = Activity & { archivedPlan: ArchivedPlan }
export type PlanDraft = { rev: number; source?: ArchivedPlan }
type ArchiveProps = {
  issue: Issue
  attachments: ReturnType<typeof useIssueAttachments>
  draft?: PlanDraft
  setDraft: (draft?: PlanDraft) => void
  background: DraftStatus
  canEdit: boolean
}

function hasPlan(event: Activity): event is PlanEvent {
  const plan = event.archivedPlan
  return !!plan && Number.isSafeInteger(plan.version) && plan.version > 0 &&
    (plan.basedOn === undefined || Number.isSafeInteger(plan.basedOn)) &&
    documentFields.every(({ key }) => typeof plan[key] === 'string' ||
      (plan[key] === undefined && !['name', 'steps', 'expected', 'conclusion'].includes(key)))
}

function fieldValue(plan: ArchivedPlan, key: keyof PlanFields, empty = '未填写') {
  const value = plan[key]
  if (!value) return <span className="dim">{empty}</span>
  return key === 'evidence' ? <PlanEvidence value={value} /> : value
}

function PlanComparison({ plan, events }: { plan: ArchivedPlan; events: PlanEvent[] }) {
  const older = events.filter(({ archivedPlan }) => archivedPlan.version < plan.version)
  const source = older.find(({ archivedPlan }) => archivedPlan.version === plan.basedOn)
  const before = (source ?? older[0])?.archivedPlan
  if (!before) return <div><small>暂无可对比的上一版</small></div>

  const changes = documentFields.filter(({ key }) => (before[key] ?? '') !== (plan[key] ?? ''))
  return (
    <details className="plan-comparison">
      <summary tabIndex={0}>
        版本对比：V{before.version} → V{plan.version} · {changes.length} 项变更
      </summary>
      {plan.basedOn !== undefined && !source && <small>来源版本不可用，已与上一可用版对比</small>}
      {!changes.length ? <p>两个版本的方案内容无差异</p> : (
        <dl>
          {changes.map(({ key, label }) => (
            <div key={key}>
              <dt>{label} · {!before[key] ? '新增' : !plan[key] ? '清空' : '修改'}</dt>
              <dd>
                <small>变更前 · V{before.version}</small>
                {fieldValue(before, key)}
              </dd>
              <dd>
                <small>变更后 · V{plan.version}</small>
                {fieldValue(plan, key, '已清空')}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </details>
  )
}

function PlanContent({ event, events }: { event: PlanEvent; events?: PlanEvent[] }) {
  const { directory } = useApp()
  const { archivedPlan: plan, user, time } = event
  const author = directory.find((m) => m.id === user)?.name ?? '成员 #' + user
  return (
    <div className="plan-content">
      <small>
        {author} 归档于 {stamp(time)}
        {plan.basedOn && ' · 基于 V' + plan.basedOn}
      </small>
      {events && <PlanComparison plan={plan} events={events} />}
      <dl className="plan-document">
        {documentFields.map((field) => (
          <div key={field.key} className={'kind' in field && ['multiline', 'media'].includes(field.kind) ? 'plan-wide' : ''}>
            <dt>{field.label}</dt>
            <dd>{fieldValue(plan, field.key)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function PlanArchive({ issue, draft, setDraft, background, canEdit, attachments }: ArchiveProps) {
  const panel = useId()
  const section = useRef<HTMLElement>(null)
  const [expanded, expand] = useState(false)
  const [version, select] = useState<number>()
  const submitted = hasSubmittedPlan(issue)
  const pending = !submitted && issue.state !== acceptanceState
  const events = issue.history.filter(hasPlan).reverse()
  const latest = events[0]
  const selected = events.find((e) => e.archivedPlan.version === version) ?? latest
  useLayoutEffect(() => {
    if (!draft) return
    const drawer = section.current?.closest<HTMLElement>('[role="dialog"]')
    if (!drawer) return
    drawer.inert = true
    return () => { drawer.inert = false }
  }, [draft])
  function start(source?: ArchivedPlan) {
    setDraft({ rev: issue.rev, source })
  }
  function close(saved = false) {
    setDraft()
    if (saved) {
      select(undefined)
      expand(true)
    }
  }
  return (
    <PlanAttachments.Provider value={attachments}>
    <section ref={section} className="plan-archive" aria-label="验证方案">
      <div className="plan-tools plan-heading">
        <div>
          <h3>验证方案</h3>
          <small role="status" className={submitted ? 'plan-submitted' : ''}>
            {submitted ? <><CheckCircle2 size={14} />已提交 V{issue.planVersion}</>
              : pending ? <><LockKeyhole size={14} />提交方案后才可确认验收</> : '无归档记录'}
          </small>
        </div>
        {canEdit && (
          <button className={pending ? 'btn' : 'link'} disabled={background.busy} onClick={() => start()}>
            <Plus size={15} />{submitted ? '新建方案' : '提交方案'}
          </button>
        )}
      </div>
      {selected && (
        <>
          <button
            className="plan-toggle"
            aria-expanded={expanded}
            aria-controls={panel}
            onClick={() => expand(!expanded)}
          >
            <FileText size={16} />
            <strong>V{selected.archivedPlan.version}</strong>
            <span className="truncate grow">{selected.archivedPlan.name}</span>
            <small>{selected === latest ? '最新' : '历史版本'}</small>
            <ChevronDown size={16} />
          </button>
          <div id={panel} hidden={!expanded}>
            {expanded && (
              <>
                <div className="plan-tools">
                  <label>
                    历史版本
                    <select
                      aria-label="历史版本"
                      value={selected.archivedPlan.version}
                      onChange={(e) => select(+e.target.value)}
                    >
                      {events.map(({ archivedPlan: p }) => (
                        <option key={p.version} value={p.version}>
                          V{p.version}{p === latest.archivedPlan ? '（最新）' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grow" />
                  {canEdit && (
                    <button className="link" disabled={background.busy} onClick={() => start(selected.archivedPlan)}>
                      <CopyPlus size={15} />另存为新版
                    </button>
                  )}
                </div>
                <PlanContent event={selected} events={events} />
              </>
            )}
          </div>
        </>
      )}
      {draft && createPortal(
        // Keep clipboard files out of the detail drawer's document-level attachment handler.
        <div onPaste={(event) => event.stopPropagation()}>
          <PlanForm
            issue={issue}
            draft={draft}
            background={background}
            canEdit={canEdit}
            latest={latest}
            close={close}
          />
        </div>, document.body,
      )}
    </section>
    </PlanAttachments.Provider>
  )
}

type FormProps = Omit<ArchiveProps, 'setDraft' | 'draft' | 'attachments'> & {
  draft: PlanDraft
  latest?: PlanEvent
  close: (saved?: boolean) => void
}

function PlanForm({ issue, draft, background, canEdit, latest, close }: FormProps) {
  const { change, project, user, toast } = useApp()
  const form = useId()
  const { source } = draft
  const models = productModelsFor(project)
  const [initialModel] = useState(() => {
    const model = productModelText(issue.productModel)
    return source ? source.productModel : models.includes(model) ? model : undefined
  })
  const [plan, set] = useState<PlanFields>(() => ({
    name: '', steps: '', expected: '', conclusion: '', productModel: initialModel,
    ...Object.fromEntries(planFields.map(({ key }) => [key, source?.[key] ?? ''])),
  }))
  const [managing, manage] = useState<'models' | 'faults'>()
  const unavailable = !!plan.productModel && !models.includes(plan.productModel)
  const [rev, rebase] = useState(draft.rev)
  const [rejected, reject] = useState(false)
  const [busy, save] = useSubmission()
  const media = usePlanEvidence(source?.evidence ?? '', busy || !canEdit, canEdit)
  const modified = media.modified || initialModel !== plan.productModel ||
    planFields.some(({ key }) => plan[key] !== (source?.[key] ?? ''))
  const conflict = rev !== issue.rev || rejected
  const missing = requiredFields.filter(({ key }) => !plan[key].trim())
  const disabled = !canEdit || busy || conflict || unavailable || media.invalid || !!missing.length
  const status = { ...background, busy: busy || background.busy, modified }
  const showModels = managing === 'models' && canEdit && canManageProductModels(user)
  const showFaults = managing === 'faults' && canEdit && canChange(user, 'fault')
  usePageGuard(showModels ? undefined : status)
  function dismiss() {
    if (canDiscard({ busy, modified })) close()
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    return save(async () => {
      let evidence: string
      try {
        evidence = await media.upload()
      } catch (error) {
        toast(error instanceof Error ? error.message : '截图上传失败，请重试')
        return
      }
      const result = await change(
        { kind: 'archivePlan', targets: [{ id: issue.id, rev }], plan: { ...plan, evidence }, basedOn: source?.version },
        '验证方案已提交并归档',
        () => reject(true),
      )
      if (result !== undefined) close(true)
    })
  }
  const editor = (
    <Modal
      title={<>
        {source ? '另存为新版 · 基于 V' + source.version : '新建验证方案'}
        <span className="plan-context" aria-hidden="true">
          {issueKey(issue.id)}<span className="truncate" title={issue.title}>{issue.title}</span>
        </span>
      </>}
      close={dismiss}
      footer={
        <>
          <div className="plan-progress-note grow" aria-live="polite">
            {missing.length ? (
              <button type="button" className="link" disabled={busy || !canEdit}
                onClick={() => document.getElementById(form + missing[0].key)?.focus()}>
                <span>必填 {requiredFields.length - missing.length}/{requiredFields.length}</span>
                <span>待填：{missing[0].label}</span>
              </button>
            ) : media.invalid ? <span className="plan-error">链接无效</span> :
              <span><CheckCircle2 size={15} />必填已完成</span>}
          </div>
          <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
          <button className="btn primary" form={form} disabled={disabled} aria-busy={busy}>
            <Archive size={15} />{busy ? '提交中…' : latest ? '提交并归档新版' : '提交并归档'}
          </button>
        </>
      }
    >
      {!canEdit && <div className="warning" role="alert">当前无权归档验证方案</div>}
      {conflict && canEdit && !busy && (
        <div className="warning plan-conflict" role="alert">
          <strong>缺陷已更新，草稿已保留</strong>
          {rev === issue.rev ? <p>正在等待最新内容同步。</p> : (
            <>
              <p>{issue.title}</p>
              {latest && (
                <details>
                  <summary tabIndex={0}>最新验证方案 V{latest.archivedPlan.version}</summary>
                  <PlanContent event={latest} />
                </details>
              )}
              <button className="btn" onClick={() => { rebase(issue.rev); reject(false) }}>
                确认更新，保留草稿
              </button>
            </>
          )}
        </div>
      )}
      <form id={form} className="archive-form" onSubmit={submit}>
        <PlanInputs id={form} issue={issue} plan={plan} set={set} media={media} disabled={busy || !canEdit}
          manageFaults={canChange(user, 'fault') ? () => manage('faults') : undefined}
          model={<PlanModelField models={models} value={plan.productModel} unavailable={unavailable}
            disabled={busy || !canEdit} manage={() => manage('models')}
            onChange={(productModel) => set({ ...plan, productModel })} />} />
      </form>
    </Modal>
  )
  // Keep local input state (including the import undo history) while managing the catalog.
  return <>
    <div hidden={showModels || showFaults} onPaste={media.paste}>{editor}</div>
    {showModels && <ProductModelManagement background={status} current={plan.productModel} close={() => manage(undefined)}
      select={(productModel) => { set({ ...plan, productModel }); manage(undefined) }} />}
    {showFaults && <Modal title="故障分类管理" close={() => manage(undefined)}
      footer={<button className="btn" onClick={() => manage(undefined)}>返回方案</button>}>
      <FaultManagement key={project.id} />
    </Modal>}
  </>
}
