import { useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { sameSampleChange } from '../../../../shared/sample-change.mjs'
import { issueKey, tags } from '../../../../shared/workspace.mjs'
import { productModelError, productModelText } from '../../../../shared/product-model.mjs'
import { canCollaborate } from '../../../../shared/permissions.mjs'
import { targets, useApp, type Draft, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { display, fields, Picker } from '../../ui/issue-fields'
import { AttachmentPicker, useAttachmentQueue } from './attachments'
import { modelLabel, ProductModelInput } from './product-model'
import { SampleChangeDetails, SampleChangeFields, sampleChangeSummary, sampleContentMissing } from './sample-change'
import { canDiscard, usePageGuard, useSubmission, type DraftStatus } from '../../core/draft-guard'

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
const draftKeys = Object.keys(defaults) as (keyof Draft)[]

function changedKeys(draft: Draft, base: Draft) {
  return draftKeys.filter((key) => {
    if (key === 'title') return draft.title.trim() !== base.title.trim()
    if (key === 'productModel') return productModelText(draft[key]) !== productModelText(base[key])
    if (key === 'tags')
      return draft.tags.length !== base.tags.length || draft.tags.some((id) => !base.tags.includes(id))
    if (key === 'sampleChange') return !sameSampleChange(draft[key], base[key])
    return draft[key] !== base[key]
  })
}

function similarity(a: string, b: string) {
  const clean = (s: string) => s.toLowerCase().replace(/[\s\p{P}]/gu, '')
  const x = clean(a),
    y = clean(b)
  if (x.length < 3) return 0
  if (y.includes(x) || x.includes(y)) return 1
  let common = 0
  for (let i = 1; i < x.length; i++) if (y.includes(x.slice(i - 1, i + 1))) common++
  return (2 * common) / (x.length + y.length - 2)
}
function summary(key: keyof Draft, draft: Draft) {
  if (key === 'sampleChange') return sampleChangeSummary(draft[key])
  if (key === 'productModel') return modelLabel(productModelText(draft[key]))
  const v = draft[key]
  if (typeof v === 'string') return v || '无'
  if (Array.isArray(v)) return v.map((i) => tags[i]).join('、') || '无'
  if (v === undefined || key === 'title' || key === 'description' || key === 'tags') return null
  return display(key, v)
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
  const [choices, pick] = useState<Partial<Record<keyof Draft, 'mine' | 'theirs'>>>({})
  const changed = changedKeys(latest, base)
  const mine = changedKeys(draft, base)
  const different = changedKeys(draft, latest)
  const conflicts = changed.filter((k) => mine.includes(k) && different.includes(k))
  const names = { ...fields, description: '缺陷描述', title: '标题', productModel: '产品型号', tags: '标签', sampleChange: '样品变更与验证' }
  function apply() {
    const updates = changed
      .filter((k) => !conflicts.includes(k) || choices[k] === 'theirs')
      .map((k) => [k, latest[k]])
    merge({ ...draft, ...Object.fromEntries(updates) })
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
              {summary(k, option === 'mine' ? draft : latest)}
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
  background,
}: {
  close: () => void
  existing?: Issue
  background?: DraftStatus
}) {
  const { change, open, issues, project, user } = useApp()
  const editable = canCollaborate(user)
  // A membership update can switch the workspace to a different project mid-draft.
  const [sourceProject] = useState(project.id)
  const projectChanged = sourceProject !== project.id
  const [draft, set] = useState<Draft>(() => {
    const { title, description, owner, priority, module, version, productModel, environment, tags } = existing ?? defaults
    return {
      title, description, owner, priority, module, version, environment, tags,
      productModel: productModelText(productModel), sampleChange: existing?.sampleChange,
    }
  })
  const [saving, save] = useSubmission()
  const queue = useAttachmentQueue()
  const [created, setCreated] = useState<number>()
  const [base, rebase] = useState(existing)
  const latest = existing ? issues.find((i) => i.id === existing.id) : undefined
  const conflict = base && latest && latest.rev !== base.rev
  const matches = !existing && !projectChanged && draft.title.trim().length >= 3
    ? issues.filter((i) => similarity(draft.title, i.title) > 0.48).slice(0, 3)
    : []
  const action = existing ? '保存修改' : '创建缺陷'
  const changed = changedKeys(draft, base ?? defaults)
  const status = {
    busy: saving,
    modified: created === undefined && changed.length > 0,
    attachments: queue.pending.length > 0,
  }
  const modelError = productModelError(draft.productModel ?? '')
  const submitDisabled = !draft.title.trim() || !!modelError || sampleContentMissing(draft.sampleChange) ||
    saving || conflict || (!!base && !status.modified)
  usePageGuard({
    ...status,
    comment: background?.comment,
    attachments: status.attachments || background?.attachments,
  })
  function dismiss() {
    if (!canDiscard(status)) return
    close()
    if (created !== undefined && !projectChanged) open(created)
  }
  function submit() {
    if (!editable || projectChanged || submitDisabled) return
    return save(async () => {
      const fields: Draft = {
        ...draft,
        title: draft.title.trim(),
        productModel: productModelText(draft.productModel),
      }
      if (!base && !fields.productModel) delete fields.productModel
      if (!base && !changed.includes('sampleChange')) delete fields.sampleChange
      const result =
        created ??
        (await change(
          base
            ? {
                kind: 'edit',
                targets: targets([base]),
                fields: Object.fromEntries(changed.map((key) => [key, fields[key]])),
              }
            : { kind: 'create', fields },
          existing ? '已保存修改' : '已创建缺陷',
        ))
      if (result === undefined) return
      if (!existing && queue.pending.length && !(await queue.upload(result))) {
        setCreated(result)
        return
      }
      close()
      if (!existing) open(result)
    })
  }
  if (projectChanged || !editable) {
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
        <SampleChangeDetails value={draft.sampleChange} />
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
            <button className="btn primary" disabled={saving || !queue.pending.length} onClick={submit}>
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
  return (
    <Modal
      title={existing ? '编辑 ' + issueKey(existing.id) : '新建缺陷'}
      close={dismiss}
      footer={
        <>
          <button className="btn" onClick={dismiss} disabled={saving}>
            取消
          </button>
          <button
            className="btn primary"
            aria-label={action}
            aria-busy={saving}
            disabled={submitDisabled}
            onClick={submit}
          >
            {queue.progress || (saving ? (existing ? '保存中…' : '创建中…') : action)}
          </button>
        </>
      }
    >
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
      <label className="field">
        缺陷标题 <em>*</em>
        <input
          autoFocus
          disabled={saving}
          maxLength={120}
          placeholder="简要描述遇到的问题"
          value={draft.title}
          onChange={(e) => set({ ...draft, title: e.target.value })}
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
        缺陷描述
        <textarea
          rows={5}
          disabled={saving}
          value={draft.description}
          maxLength={5000}
          onChange={(e) => set({ ...draft, description: e.target.value })}
          placeholder={'复现步骤\n实际结果\n预期结果'}
        />
      </label>
      <fieldset
        className="form-grid"
        disabled={saving}
        style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
      >
        {(['priority', 'owner', 'module', 'version', 'environment'] as const).map((k) => (
          <div className="field" key={k}>
            {fields[k]}
            <Picker
              field={k}
              value={draft[k]}
              ownerRequired={latest?.state === 1}
              onChange={(v) => !saving && set({ ...draft, [k]: v })}
            />
          </div>
        ))}
        <ProductModelInput
          value={draft.productModel ?? ''}
          error={modelError}
          onChange={(productModel) => set({ ...draft, productModel })}
        />
      </fieldset>
      <SampleChangeFields
        value={draft.sampleChange}
        disabled={saving}
        onChange={(sampleChange) => set({ ...draft, sampleChange })}
      />
      <div className="field">
        标签
        <div className="tags">
          {tags.map((t, i) => (
            <button
              key={t}
              disabled={saving}
              className={draft.tags.includes(i) ? 'active' : ''}
              onClick={() =>
                set({
                  ...draft,
                  tags: draft.tags.includes(i) ? draft.tags.filter((id) => id !== i) : [...draft.tags, i],
                })
              }
            >
              {display('tag', i)}
              {draft.tags.includes(i) && <Check size={13} />}
            </button>
          ))}
        </div>
      </div>
      {!existing && <AttachmentPicker queue={queue} disabled={saving} />}
    </Modal>
  )
}
