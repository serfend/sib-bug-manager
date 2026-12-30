import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, ClipboardList, Eraser, Link2, RotateCcw, Zap } from 'lucide-react'
import { sameSampleChange } from '../../../../shared/sample-change.mjs'
import {
  isTraceKey, productionSummary, sameProduction, traceError, traceKeys, traceLabels,
} from '../../../../shared/product-trace.mjs'
import { ProductTraceDetails, ProductTraceFields } from './product-trace'
import {
  caseResults, dateError, defectKeys, defectLabels, gsxFields, sameTestLink, testLinksOf,
} from '../../../../shared/defect-fields.mjs'
import type { DefectSource, TestLink, TestPlan } from '../../../../shared/workspace-types'
import { sourceKey, sourceTypes } from '../../../../shared/defect-sources.mjs'
import { DefectDetails, DefectEditor, DefectLongField, testCaption } from './defect-fields'
import { maxTestLinks, sameTestLinks, testLinkError } from './test-link-fields.mjs'
import { caseMember } from './case-runs'
import { evidenceAction, runEvidence } from './run-evidence.mjs'
import { EvidenceSelection } from './step-evidence'
import { evidenceCopy, evidenceError, evidencePath, type EvidenceFile } from './step-evidence-api'
import { gsxDraftError } from './gsx-draft.mjs'
import { attachmentsChanged } from './draft-store.mjs'
import { DraftNotice, DraftSave, useIssueDrafts } from './issue-drafts'
import { issueKey } from '../../../../shared/workspace.mjs'
import { tagsFor } from '../../../../shared/issue-tags.mjs'
import { TagField } from './tag-management'
import { canSelectModel, productModelError, productModelText } from '../../../../shared/product-model.mjs'
import { versionsFor } from '../../../../shared/project-versions.mjs'
import {
  canCreateIssue, canEditIssueForm, canIssue, canManageProductModels, canWriteIssues, issueFieldAction,
} from '../../../../shared/permissions.mjs'
import { ownerFields, ownerIds, sameOwners } from '../../../../shared/issue-owners.mjs'
import { assignmentFields, matchTransfer } from '../../../../shared/transfer-presets.mjs'
import { useTransfers } from './use-transfers'
import { stamp } from '../../core/time'
import { targets, useApp, type Draft, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { display, fields, Picker } from '../../ui/issue-fields'
import { IssueOwners, Person } from '../../ui/people'
import { OwnerPicker } from '../../ui/owner-picker'
import { attachmentLimits, AttachmentPicker, useAttachmentQueue } from './attachments'
import { duplicateCandidates, duplicateMatches, titleProfile } from './duplicates.mjs'
import { modelLabel, ProductModelInput } from './product-model'
import { ProductModelManagement } from './product-model-management'
import { SampleChangeDetails, SampleChangeFields, sampleChangeSummary, sampleContentMissing } from './sample-change'
import { canDiscard, usePageGuard, useSubmission, type DraftStatus } from '../../core/draft-guard'
import './gsx-fields.css'
import './editor.css'

const defaults: Draft = {
  title: '',
  description: '',
  owner: 0,
  priority: 2,
  module: 0,
  version: 0,
  productModel: '',
  environment: 1,
  tags: [],
  sampleChange: undefined,
}
type DraftKey = Exclude<keyof Draft, 'testLink' | 'owners' | 'transferDepartment'>
const draftKeys: DraftKey[] = [...Object.keys(defaults) as DraftKey[], ...defectKeys,
  ...traceKeys, 'production',
  ...Object.keys(gsxFields) as (keyof typeof gsxFields)[], 'testLinks']

function initialDraft(defaultId: number, existing?: Issue, link?: TestLink): Draft {
  if (!existing) return { ...defaults, version: defaultId, testLinks: link ? [link] : [] }
  const { title, description, owner, priority, module, version, productModel, environment, tags } = existing
  return {
    title, description, owner, owners: existing.owners, priority, module, version, environment, tags,
    transferDepartment: existing.transferDepartment,
    ...Object.fromEntries(defectKeys.map((k) => [k, existing[k]])),
    ...(existing.defectProfile === 'gsx' && {
      tester: existing.tester, department: existing.department, affiliation: existing.affiliation,
    }),
    testLinks: testLinksOf(existing),
    batchNumber: existing.batchNumber, bluetoothNumber: existing.bluetoothNumber, serialNumber: existing.serialNumber,
    production: existing.production,
    productModel: productModelText(productModel), sampleChange: existing.sampleChange,
  }
}

function changedKeys(draft: Draft, base: Draft) {
  return draftKeys.filter((key) => {
    // The standard form merges a receiving department and its owners as one assignment.
    if (key === 'owner') return !sameOwners(ownerIds(draft), ownerIds(base)) ||
      (draft.transferDepartment ?? '') !== (base.transferDepartment ?? '')
    if (isTraceKey(key)) return (draft[key] ?? '').trim() !== (base[key] ?? '').trim()
    if (key === 'production') return !sameProduction(draft[key], base[key])
    if (key === 'testLinks') return !sameTestLinks(draft, base)
    if (key === 'department' || key === 'affiliation')
      return (draft[key] ?? '').trim() !== (base[key] ?? '').trim()
    if (Object.hasOwn(defectLabels, key)) return (draft[key] ?? '') !== (base[key] ?? '')
    if (key === 'title') return draft.title.trim() !== base.title.trim()
    if (key === 'productModel') return productModelText(draft[key]) !== productModelText(base[key])
    if (key === 'tags')
      return draft.tags.length !== base.tags.length || draft.tags.some((id) => !base.tags.includes(id))
    if (key === 'sampleChange') return !sameSampleChange(draft[key], base[key])
    return draft[key] !== base[key]
  })
}

function summary(key: DraftKey, draft: Draft, plans: TestPlan[], tags: ReturnType<typeof tagsFor>) {
  if (key === 'owner') return <>{draft.transferDepartment}<IssueOwners issue={draft} full /></>
  if (key === 'testLinks') return testLinksOf(draft).map((link) => testCaption(plans, link)).join('\n') || '未关联'
  if (key === 'tester') return draft.tester ? <Person id={draft.tester} source="directory" /> : '未选择'
  if (key === 'department' || key === 'affiliation') return draft[key]?.trim() || '无'
  if (Object.hasOwn(defectLabels, key)) return String(draft[key] || '无')
  if (isTraceKey(key)) return draft[key]?.trim() || '未填写'
  if (key === 'production') return productionSummary(draft[key]) || '未注明'
  if (key === 'sampleChange') return sampleChangeSummary(draft[key])
  if (key === 'productModel') return modelLabel(productModelText(draft[key]))
  const v = draft[key]
  if (typeof v === 'string') return v || '无'
  if (Array.isArray(v)) return v.map((i) => tags[i]?.name).join('、') || '无'
  if (v === undefined || key === 'title' || key === 'description' || key === 'tags') return null
  return display(key as keyof typeof fields, v, key === 'priority')
}
function Reconcile({
  base,
  latest,
  draft,
  merge,
}: {
  base: Issue
  latest: Issue
  draft: Draft
  merge: (next: Draft) => void
}) {
  const [choices, pick] = useState<Partial<Record<DraftKey, 'mine' | 'theirs'>>>({})
  const { project } = useApp()
  const changed = changedKeys(latest, base)
  const mine = changedKeys(draft, base)
  const different = changedKeys(draft, latest)
  const conflicts = changed.filter((k) => mine.includes(k) && different.includes(k))
  const names = { ...fields, ...defectLabels, ...gsxFields, testLinks: '关联测试', description: '缺陷描述',
    ...traceLabels, production: '生产制样',
    title: '标题', productModel: '产品型号', tags: '标签', sampleChange: '样品变更与验证' }
  function apply() {
    const updates = changed
      .filter((k) => !conflicts.includes(k) || choices[k] === 'theirs')
      .map((k) => [k, k === 'testLinks' ? testLinksOf(latest) : latest[k]])
    merge({ ...draft, ...Object.fromEntries(updates),
      ...(updates.some(([key]) => key === 'owner') && { owners: latest.owners, transferDepartment: latest.transferDepartment }) })
  }
  return (
    <div className="warning">
      <strong>其他成员已修改此缺陷</strong>
      <p>
        {changed.length ? '对方更新了' + changed.map((k) => names[k]).join('、') : '对方更新了状态'}。
        {conflicts.length ? '请确认冲突字段。' : '你的草稿将保留。'}
      </p>
      {conflicts.map((k) => (
        <section key={k}>
          {names[k]}
          {(['mine', 'theirs'] as const).map((option) => (
            <label key={option}>
              <input
                type="radio"
                name={k}
                checked={choices[k] === option}
                onChange={() => pick({ ...choices, [k]: option })}
              />
              {option === 'mine' ? '我的草稿：' : '最新版本：'}
              {summary(k, option === 'mine' ? draft : latest, project.testPlans ?? [], tagsFor(project.tagCatalog))}
            </label>
          ))}
        </section>
      ))}
      <button className="btn" disabled={conflicts.some((k) => !choices[k])} onClick={apply}>
        合并到草稿
      </button>
    </div>
  )
}

export function Editor({
  close,
  existing,
  link,
  source,
  background,
}: {
  close: () => void
  existing?: Issue
  link?: TestLink
  source?: DefectSource
  background?: DraftStatus
}) {
  const { change, open, issues, project, user, members, directory, toast } = useApp()
  const latest = existing ? issues.find((i) => i.id === existing.id) : undefined
  const target = latest ?? existing ?? { project: project.id, reporter: user.id }
  const editable = existing ? canEditIssueForm(user, target) : canCreateIssue(user, project, !!link)
  const allowed = (key: DraftKey) => {
    const action = issueFieldAction(key)
    return (!existing && action === 'edit') || canIssue(user, action, target)
  }
  const versions = versionsFor(project.versionCatalog)
  // Resolve once, never from a later retry or a fallback project with overlapping plan and case IDs.
  const [origin, setOrigin] = useState(() => ({
    project: project.id, actor: user.id, link, defaultId: versions.defaultId,
    evidence: !existing && editable ? runEvidence(project, link) : undefined,
  }))
  const projectChanged = origin.project !== project.id || origin.actor !== user.id
  const writable = useRef(false)
  useLayoutEffect(() => {
    writable.current = editable && !projectChanged
    return () => { writable.current = false }
  }, [editable, projectChanged])
  const gsx = project.defectProfile === 'gsx'
  const [storedDraft, set] = useState<Draft>(() => ({
    ...initialDraft(origin.defaultId, existing, origin.link), ...origin.evidence?.fields,
    ...(source && { title: source.title, description: source.detail }),
  }))
  const [again, setAgain] = useState(false)
  const [managingModels, manageModels] = useState(false)
  const [sequence, advance] = useState(0)
  const [submitting, save] = useSubmission()
  const queue = useAttachmentQueue()
  const [selectedFiles, selectFiles] = useState<EvidenceFile[]>([])
  const [copyProblem, setCopyProblem] = useState('')
  const [created, setCreated] = useState<number>()
  const [base, rebase] = useState(existing)
  const [manual, setManual] = useState(false)
  const canAuto = !existing && editable && !projectChanged && allowed('owner')
  const transfers = useTransfers(canAuto || (gsx && editable && !projectChanged), gsx)
  const automatic = canAuto && !manual ? matchTransfer(transfers.items, transfers.contacts, storedDraft) : undefined
  // Derived assignments never leak back into the source draft when a condition stops matching.
  const draft = automatic ? { ...storedDraft, ...assignmentFields(automatic.recipients, project, automatic.department) } : storedDraft
  function patchDraft(patch: Partial<Draft>) {
    if (Object.hasOwn(patch, 'department')) {
      setManual(true)
      set({ ...draft, ...patch })
    } else set({ ...storedDraft, ...patch })
  }
  function assign(ids: number[], department?: string) {
    if (saving) return
    const keepTeam = department === undefined && sameOwners(ownerIds(draft), ids)
    setManual(true)
    set({ ...storedDraft, transferDepartment: keepTeam ? draft.transferDepartment : undefined,
      ...assignmentFields(ids, project, department) })
  }
  const conflict = base && latest && latest.rev !== base.rev
  const query = useMemo(() => titleProfile(draft.title), [draft.title])
  const suggest = !existing && !projectChanged && editable && created === undefined && !!query
  const candidates = useMemo(() => suggest ? duplicateCandidates(issues) : [], [issues, suggest])
  const matches = useMemo(() => duplicateMatches(query, candidates), [query, candidates])
  const action = existing ? '保存修改' : '创建缺陷'
  const evidence = origin.evidence
  const content = { draft, pending: queue.pending, selected: selectedFiles, link: origin.link, evidence }
  const drafts = useIssueDrafts(!existing && editable && !projectChanged && created === undefined, content, (next) => {
    setOrigin({ ...origin, link: next.link, evidence: next.evidence })
    setManual(true)
    set(next.draft)
    queue.setPending(next.pending)
    selectFiles(next.selected)
    setCopyProblem('')
    advance((n) => n + 1)
  }, source?.id)
  const saving = submitting || drafts.busy
  const contentDisabled = saving || !allowed('title')
  const filesPath = evidence && !evidence.legacy ? evidencePath(origin.project, evidence.link) : undefined
  const combined = [...selectedFiles, ...queue.pending.map(({ file }) => file)]
  const overQuota = combined.length > attachmentLimits.count ||
    combined.reduce((sum, file) => sum + file.size, 0) > attachmentLimits.total
  const prefill = evidence && evidenceAction(draft, evidence.fields)
  const links = testLinksOf(draft)
  const detached = evidence && !links.some((l) => sameTestLink(l, evidence.link))
  const nextLink = origin.evidence ? undefined : origin.link
  const initial = initialDraft(origin.defaultId, undefined, origin.link)
  const changed = changedKeys(draft, base ?? initial)
  const denied = changed.filter((key) => !allowed(key))
  if (!base && links.length && !allowed('testLinks') && !denied.includes('testLinks')) denied.push('testLinks')
  const uploadBlocked = combined.length > 0 && !queue.editable
  const untouched = !existing && !changedKeys(storedDraft, evidence
    ? { ...initial, ...evidence.fields, testLinks: [evidence.link] } :
      source ? { ...initial, title: source.title, description: source.detail } : initial).length
  const modified = drafts.active
    ? changedKeys(draft, drafts.active.draft).length > 0 || !sameTestLink(origin.link, drafts.active.link)
    : changed.length > 0 && !untouched
  const filesChanged = attachmentsChanged(content, drafts.active)
  const status = {
    busy: saving,
    modified: created === undefined && (modified || (filesChanged && !combined.length)),
    attachments: filesChanged && combined.length > 0,
  }
  // A saved draft can outlive a catalog entry or a member's access. Preserve unchanged historical values.
  const model = productModelText(draft.productModel)
  const modelError = productModelError(draft.productModel ?? '') ||
    (model && model !== productModelText(base?.productModel) && !canSelectModel(project, model)
      ? '此型号已不可用，请重新选择或清空' : '')
  const ownerUnavailable = !gsx && changed.includes('owner') &&
    ownerIds(draft).some((id) => !members.some((m) => m.id === id && canWriteIssues(m, project.id)))
  const linkError = testLinkError(project.testPlans ?? [], links) ||
    (detached && (prefill?.clear || selectedFiles.length) ? '预填证据与测试关联不一致' : '')
  const requiredError = gsx ? gsxDraftError(draft, members.filter((m) => canWriteIssues(m, project.id)), base) : ''
  const tags = tagsFor(project.tagCatalog)
  const unavailable = draft.tags.filter((id) => !tags[id] || (tags[id].archived && !base?.tags.includes(id)))
  const versionUnavailable = draft.version !== base?.version &&
    (!versions.items[draft.version] || versions.items[draft.version].archived)
  const submitDisabled = !draft.title.trim() || !!requiredError || !!modelError || ownerUnavailable || versionUnavailable ||
    (canAuto && !manual && !transfers.data && !transfers.problem) ||
    sampleContentMissing(draft.sampleChange) ||
    !!unavailable.length ||
    traceKeys.some((key) => traceError(key, draft[key] ?? '')) ||
    saving || overQuota || uploadBlocked || !!denied.length || conflict || !!dateError(draft) ||
    (!!linkError && (!base || changed.includes('testLinks'))) ||
    (!!base && !status.modified)
  const guard = {
    ...status,
    comment: background?.comment,
    attachments: status.attachments || background?.attachments,
  }
  const showModels = managingModels && canManageProductModels(user) && editable && !projectChanged && created === undefined
  usePageGuard(showModels ? undefined : guard)
  function dismiss() {
    if (!canDiscard(status)) return
    close()
    if (created !== undefined && writable.current) open(created)
  }
  function submit() {
    if (!editable || projectChanged || saving || (created === undefined && submitDisabled)) return
    return save(async () => {
      const copies: File[] = []
      if (filesPath && created === undefined && selectedFiles.length) {
        setCopyProblem('')
        for (const file of selectedFiles) {
          try {
            copies.push(await evidenceCopy(filesPath, origin.actor, file))
          } catch (error) {
            setCopyProblem(file.name + '：' + evidenceError(error) + '。请取消勾选或重试。')
            return
          }
          if (!writable.current) return
        }
      }
      const fields: Draft = {
        ...draft,
        title: draft.title.trim(),
        productModel: model,
      }
      if (!base && !fields.productModel) delete fields.productModel
      if (!base && !fields.transferDepartment) delete fields.transferDepartment
      if (!base && !changed.includes('sampleChange')) delete fields.sampleChange
      if (!base && !fields.testLinks?.length) delete fields.testLinks
      for (const key of traceKeys) {
        if (changed.includes(key)) fields[key] = fields[key]?.trim() ?? ''
        else delete fields[key]
      }
      if (!base && !fields.production?.type) delete fields.production
      const result =
        created ??
        (await change(
          base
            ? {
                kind: 'edit',
                targets: targets([base]),
                fields: {
                  ...Object.fromEntries(changed.map((key) => [key, fields[key]])),
                  ...(changed.includes('owner') && fields.owners && { owners: fields.owners }),
                  ...(changed.includes('owner') && (fields.transferDepartment || base.transferDepartment) &&
                    { transferDepartment: fields.transferDepartment ?? '' }),
                },
              }
            : { kind: 'create', fields: source ? { ...fields,
              sourceLink: { project: origin.project, id: source.id, action: 'link' } } : fields },
          existing ? '已保存修改' : source ? '已创建缺陷并关联 ' + sourceKey(source) : '已创建缺陷',
        ))
      if (result === undefined) return
      if (!existing) {
        const cleanup = created === undefined ? await drafts.created() : undefined
        if (copies.length) selectFiles([])
        const uploaded = (!queue.pending.length && !copies.length) ||
          (writable.current && await queue.upload(result, undefined, copies))
        if (cleanup && writable.current) toast(cleanup)
        if (!uploaded || !writable.current) {
          setCreated(result)
          return
        }
      }
      if (!writable.current) return
      if (!existing && again) {
        // Reset only after every attachment finished, including retries for a committed issue.
        setCreated(undefined)
        setOrigin({ ...origin, link: nextLink, evidence: undefined, defaultId: versions.defaultId })
        set(initialDraft(versions.defaultId, undefined, nextLink))
        setManual(false)
        advance((n) => n + 1)
        return
      }
      close()
      if (!existing) open(result)
    })
  }
  if (projectChanged || !editable) {
    if (evidence || drafts.active || origin.actor !== user.id) return (
      <Modal title={projectChanged ? '原项目已不可用' : '权限已变为只读'} close={dismiss}>
        <p className="warning" role="alert">项目权限已变更，执行证据与草稿已隐藏，无法继续提交。</p>
      </Modal>
    )
    return (
      <Modal title={projectChanged ? '原项目已不可用' : '权限已变为只读'} close={dismiss}>
        <p className="warning" role="alert">
          {projectChanged ? '项目权限已变更，无法继续提交到原项目。' :
            created ? issueKey(created) + ' 已创建，无法继续上传附件。' : '草稿已保留，可复制内容，无法提交。'}
        </p>
        <label className="field">
          缺陷标题
          <input readOnly value={draft.title} />
        </label>
        {draft.productModel && (
          <label className="field">
            产品型号
            <input readOnly value={draft.productModel} />
          </label>
        )}
        <label className="field">
          缺陷描述
          <textarea readOnly rows={5} value={draft.description} />
        </label>
        <ProductTraceDetails value={draft} />
        <SampleChangeDetails value={draft.sampleChange} />
        <DefectDetails value={projectChanged ? { ...draft, testLinks: [] } : draft} />
      </Modal>
    )
  }
  if (created !== undefined) {
    return (
      <Modal
        title={issueKey(created) + ' 已创建'}
        close={dismiss}
        footer={
          <>
            <button className="btn" disabled={saving} onClick={dismiss}>
              查看缺陷
            </button>
            <button className="btn primary" disabled={saving || !queue.pending.length || !queue.editable} onClick={submit}>
              重试上传
            </button>
          </>
        }
      >
        {queue.pending.length > 0 && <strong>以下附件尚未上传</strong>}
        <AttachmentPicker queue={queue} disabled={saving} />
      </Modal>
    )
  }
  const editor = (
    <Modal
      key={sequence}
      title={existing ? '编辑 ' + issueKey(existing.id) : '新建缺陷'}
      close={dismiss}
      footer={
        <>
          {gsx && <>
            <span className="gsx-required" role="status">{requiredError}</span>
            {!existing && <label className="gsx-again">
              <input type="checkbox" disabled={saving} checked={again} onChange={(e) => setAgain(e.target.checked)} />
              继续新建
            </label>}
          </>}
          {!existing && <DraftSave drafts={drafts} status={status} hasSource={!!origin.link || !!source} />}
          <button className="btn" onClick={dismiss} disabled={saving}>
            取消
          </button>
          <button
            className="btn primary"
            aria-label={action}
            aria-busy={submitting}
            disabled={submitDisabled}
            onClick={submit}
          >
            {queue.progress || (submitting ? (existing ? '保存中…' : '创建中…') : action)}
          </button>
        </>
      }
    >
      {!existing && <DraftNotice drafts={drafts} status={status} />}
      {source && <div className="issue-source-line">
        <Link2 size={16} />{sourceTypes[source.type].name} · {sourceKey(source)}
        <strong className="truncate" title={source.title}>{source.title}</strong>
      </div>}
      {!!denied.length && <div className="warning" role="alert">
        部分字段已无修改权限。
        <button className="link" disabled={saving} onClick={() => {
          const original = initialDraft(origin.defaultId, base)
          const restored = Object.fromEntries(denied.map((key) => [key, original[key]]))
            if (denied.includes('owner')) {
              restored.owners = original.owners
              restored.transferDepartment = original.transferDepartment
            }
          set({ ...draft, ...restored })
        }}>还原受限字段</button>
      </div>}
      {uploadBlocked && <p className="warning" role="alert">当前无权上传附件，请移除待上传文件。</p>}
      {!saving && conflict && (
        <Reconcile
          key={latest.rev}
          base={base}
          latest={latest}
          draft={draft}
          merge={(next) => {
            rebase(latest)
            set(next)
          }}
        />
      )}
      {evidence && (
        <section className="run-evidence" aria-label="执行来源">
          <div className="run-evidence-head">
            <ClipboardList size={16} />
            <strong>第 {evidence.link.run} 条记录 · {caseResults[evidence.result]}</strong>
            {evidence.version != null && <span>v{evidence.version}</span>}
            {evidence.legacy && <span>旧版摘要</span>}
            {prefill && (!detached || prefill.clear) && (
              <button type="button" className="link" disabled={saving}
                onClick={() => patchDraft(prefill.patch)}>
                {prefill.clear ? <><Eraser size={15} />清除预填</> : <><RotateCcw size={15} />恢复预填</>}
              </button>
            )}
          </div>
          <div>执行来源：{evidence.planName} / {evidence.code}</div>
          <small>{caseMember(directory, evidence.executor)} · {stamp(evidence.executed)}</small>
          {detached && (prefill?.clear || selectedFiles.length > 0) && (
            <div className="run-evidence-detached">
              预填来源未关联
              <button type="button" className="link" disabled={saving || links.length >= maxTestLinks}
                onClick={() => patchDraft({ testLinks: [evidence.link, ...links] })}>
                <Link2 size={15} />恢复关联
              </button>
            </div>
          )}
          {filesPath && (queue.editable || !!selectedFiles.length) && <EvidenceSelection path={filesPath} files={selectedFiles} disabled={saving}
            change={(next) => { selectFiles(next); setCopyProblem('') }} />}
          {copyProblem && <div role="alert" className="step-file-error">{copyProblem}</div>}
          {overQuota && <div role="alert" className="step-file-error">缺陷附件合计最多 10 份、20 MB，请减少选择。</div>}
        </section>
      )}
      <div className="issue-compose">
        <div className="issue-description">
          <label className="field">
            缺陷标题 <em aria-hidden="true">*</em>
            <input
              autoFocus
              required
              aria-label="缺陷标题"
              disabled={contentDisabled}
              maxLength={gsx ? 255 : 120}
              placeholder="简要描述遇到的问题"
              value={draft.title}
              onChange={(e) => patchDraft({ title: e.target.value })}
            />
          </label>
          {matches.length > 0 && (
            <div className="matches">
              <small>可能重复的缺陷</small>
              {matches.map((i) => (
                <a key={i.id} href={'#' + i.id} target="_blank" rel="noreferrer">
                  {issueKey(i.id)}　{i.title}
                  <ChevronRight size={14} />
                </a>
              ))}
            </div>
          )}
          <label className="field">
            缺陷描述{gsx && <em aria-hidden="true"> *</em>}
            <textarea
              rows={5}
              required={gsx}
              aria-label="缺陷描述"
              disabled={contentDisabled}
              value={draft.description}
              maxLength={5000}
              onChange={(e) => patchDraft({ description: e.target.value })}
              placeholder={'复现步骤\n实际结果\n预期结果'}
            />
          </label>
          {evidence && <DefectLongField name="steps" value={draft} disabled={saving}
            patch={patchDraft} />}
          <TagField tags={tags} value={draft.tags} original={base?.tags} unavailable={unavailable} disabled={saving || !allowed('tags')}
            onChange={(tags) => patchDraft({ tags })} />
          {!existing && (queue.editable || !!queue.pending.length) &&
            <AttachmentPicker measurements queue={queue} disabled={saving} stored={selectedFiles} />}
        </div>
        <div className="issue-attributes">
          <fieldset
            className="form-grid"
            disabled={saving}
            style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
          >
            {(['priority', 'owner', 'module', 'version', 'environment'] as const).map((k) => (
              <div className="field" key={k}>
                {fields[k]}{gsx && (k === 'owner' || k === 'priority') && <em aria-hidden="true"> *</em>}
                {k === 'owner' ? (
                  <OwnerPicker draft={draft} issue={latest ?? base} onChange={assign} />
                ) : (
                  <Picker field={k} value={draft[k]} readOnly={!allowed(k)}
                    onChange={(v) => !saving && patchDraft({ [k]: v })} />
                )}
                {k === 'owner' && automatic && <small className="owner-routing" role="status">
                  <Zap size={13} />自动指定：{automatic.name}{automatic.department && ' · ' + automatic.department}
                </small>}
                {k === 'owner' && !automatic && draft.transferDepartment &&
                  <small className="owner-routing">转接部门：{draft.transferDepartment}</small>}
                {k === 'owner' && canAuto && manual && transfers.items.some(i => i.enabled && i.match) &&
                  <small className="owner-routing"><button type="button" className="link" onClick={() => {
                    set({ ...storedDraft, ...ownerFields([]), transferDepartment: undefined, department: undefined })
                    setManual(false)
                  }}><RotateCcw size={12} />恢复自动指定</button></small>}
                {k === 'owner' && canAuto && !manual && transfers.problem &&
                  <small className="owner-routing">预设加载失败<button type="button" className="link" onClick={transfers.retry}>重试</button></small>}
                {k === 'owner' && ownerUnavailable &&
                  <small className="owner-error" role="alert">负责人已无项目协作权限，请重新选择</small>}
                {k === 'version' && versionUnavailable &&
                  <small className="owner-error" role="alert">版本已归档或不可用，请重新选择</small>}
              </div>
            ))}
            {!allowed('productModel') ? <div className="field">产品型号<span>{modelLabel(model)}</span></div> : <ProductModelInput
              value={draft.productModel ?? ''}
              error={modelError}
              manage={canManageProductModels(user) ? () => manageModels(true) : undefined}
              onChange={(productModel) => patchDraft({ productModel })}
            />}
          </fieldset>
          <ProductTraceFields value={draft} disabled={contentDisabled} patch={patchDraft} />
          <DefectEditor value={draft} disabled={contentDisabled} linksDisabled={saving || !allowed('testLinks')}
            linkError={linkError} inlineSteps={!!evidence} departments={transfers.departmentSource}
            patch={patchDraft} />
          <SampleChangeFields
            value={draft.sampleChange}
            disabled={saving || !allowed('sampleChange')}
            onChange={(sampleChange) => patchDraft({ sampleChange })}
          />
        </div>
      </div>
    </Modal>
  )
  return <>
    <div hidden={showModels}>{editor}</div>
    {showModels && <ProductModelManagement fromIssue background={guard} current={model}
      close={() => manageModels(false)}
      select={(productModel) => { patchDraft({ productModel }); manageModels(false) }} />}
  </>
}
