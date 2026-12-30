import { useState } from 'react'
import { Check, FileSearch, Link2, Unlink } from 'lucide-react'
import { sourceKey, sourceLimits, sourceStatuses, sourceTypes, validSourceFields } from '../../../../shared/defect-sources.mjs'
import { canIssue, canWriteIssues } from '../../../../shared/permissions.mjs'
import { issueKey, statesFor } from '../../../../shared/workspace.mjs'
import type { DefectSource, SourceFields, SourceType } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { targets, useApp, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { Status } from '../../ui/issue-fields'
import { memberTitle } from '../../ui/people'
import { SearchInput } from '../../ui/search-form'
import { Similarity } from '../knowledge/similarity'

function today() {
  const date = new Date()
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

export function SourceForm({ type, existing, close, saved }: {
  type: SourceType; existing?: DefectSource; close: () => void; saved: (id: number) => void
}) {
  const { user, members, directory, project, change } = useApp()
  const labels = sourceTypes[type]
  const [base] = useState<SourceFields>(() => ({
    title: existing?.title ?? '', subject: existing?.subject ?? '', reference: existing?.reference ?? '',
    owner: existing?.owner ?? user.id, status: existing?.status ?? '待处理', date: existing?.date ?? today(),
    detail: existing?.detail ?? '',
  }))
  const [fields, set] = useState(base)
  const [busy, run] = useSubmission()
  const modified = (Object.keys(base) as (keyof SourceFields)[]).some(key => fields[key] !== base[key])
  const guard = { busy, modified }
  usePageGuard(guard)
  const dismiss = () => { if (canDiscard(guard)) close() }
  const current = project.defectSources?.find(row => row.id === existing?.id)
  const owners = members.filter(member => canWriteIssues(member, project.id))
  const previous = directory.find(member => member.id === fields.owner)
  const reference = fields.reference.trim().toLowerCase()
  const duplicate = reference && project.defectSources?.some(row => row.id !== existing?.id &&
    row.type === type && row.reference.toLowerCase() === reference)
  const problem = existing && existing.rev !== current?.rev ? '其他成员已更新这条来源，请重新打开后编辑。' :
    duplicate ? labels.reference + '已存在' : ''
  const disabled = busy || !!problem || !modified || !validSourceFields(fields)
  const title = (existing ? '编辑' : '登记') + labels.name
  function submit() {
    if (disabled) return
    void run(async () => {
      const id = await change(existing ?
        { kind: 'defectSource', action: 'edit', id: existing.id, rev: existing.rev, fields } :
        { kind: 'defectSource', action: 'create', type, fields }, existing ? '已保存修改' : '已登记' + labels.name)
      if (id !== undefined) saved(id)
    })
  }
  return <Modal title={title} close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className="btn primary" form="source-form" disabled={disabled} aria-busy={busy}>
      <Check size={16} />{busy ? '保存中…' : existing ? '保存修改' : '确认登记'}
    </button>
  </>}>
    <form id="source-form" onSubmit={e => { e.preventDefault(); submit() }}>
      <label className="field">{labels.name}标题 <em aria-hidden>*</em>
        <input autoFocus required maxLength={sourceLimits.title} value={fields.title}
          placeholder={type === 'design' ? '简述变更内容' : '简述客户反馈的问题'}
          onChange={e => set({ ...fields, title: e.target.value })} />
      </label>
      {!existing && <Similarity kind={type} title={fields.title} detail={fields.detail}
        disabled={busy} append={detail => set({ ...fields, detail })} />}
      <div className="source-fields">
        <label className="field">{labels.reference}
          <input maxLength={sourceLimits.reference} placeholder="选填" value={fields.reference}
            onChange={e => set({ ...fields, reference: e.target.value })} />
        </label>
        <label className="field">{labels.date} <em aria-hidden>*</em>
          <input required type="date" value={fields.date} onChange={e => set({ ...fields, date: e.target.value })} />
        </label>
        <label className="field">{labels.subject}
          <input maxLength={sourceLimits.subject} placeholder={type === 'design' ? '产品、部件或模块' : '客户或单位名称'}
            value={fields.subject} onChange={e => set({ ...fields, subject: e.target.value })} />
        </label>
        <label className="field">负责人
          <select value={fields.owner} onChange={e => set({ ...fields, owner: +e.target.value })}>
            {!owners.some(m => m.id === fields.owner) && <option disabled value={fields.owner}>
              {previous ? memberTitle(previous) : '原负责人'}（不可选）
            </option>}
            {owners.map(member => <option key={member.id} value={member.id}>{memberTitle(member)}</option>)}
          </select>
        </label>
      </div>
      <div className="field">处理状态
        <div className="source-choices" role="group" aria-label="处理状态">
          {sourceStatuses.map(status => <button type="button" key={status} data-state={status}
            aria-pressed={status === fields.status} onClick={() => set({ ...fields, status })}>
            <span className="source-dot" />{status}
          </button>)}
        </div>
      </div>
      <label className="field">{labels.detail}
        <textarea rows={4} maxLength={sourceLimits.detail} value={fields.detail}
          placeholder={type === 'design' ? '变更原因、前后差异及影响' : '问题现象、发生场景及客户诉求'}
          onChange={e => set({ ...fields, detail: e.target.value })} />
      </label>
      {problem && <div className="warning" role="alert">{problem}</div>}
    </form>
  </Modal>
}

export function SourceLinks({ source, remove, close, saved }: {
  source: DefectSource; remove?: Issue; close: () => void; saved: () => void
}) {
  const { project, issues, user, change } = useApp()
  const [query, search] = useState('')
  const [state, filter] = useState('')
  const [limit, more] = useState(60)
  const [picked, select] = useState<number[]>([])
  const [busy, run] = useSubmission()
  usePageGuard({ busy })
  const candidates = issues.filter(i => !i.sourceIds?.includes(source.id) && canIssue(user, 'edit', i))
  const selected = remove ? [remove] : candidates.filter(i => picked.includes(i.id))
  const keyword = query.trim().toLowerCase()
  const rows = candidates.filter(i => (!state || i.state === +state) &&
    (issueKey(i.id) + ' ' + i.title).toLowerCase().includes(keyword))
  function submit() {
    if (!selected.length) return
    void run(async () => {
      const result = await change({ kind: 'edit', targets: targets(selected),
        fields: { sourceLink: { project: project.id, id: source.id, action: remove ? 'unlink' : 'link' } } },
      remove ? '已解除关联' : '已关联 ' + selected.length + ' 条缺陷')
      if (result !== undefined) saved()
    })
  }
  const dismiss = () => { if (!busy) close() }
  return <Modal title={remove ? '解除关联' : '关联已有缺陷'} small={!!remove} close={dismiss} footer={<>
    {!remove && <span className="grow dim">已选 {selected.length} / 100</span>}
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className="btn primary" disabled={busy || !selected.length} aria-busy={busy} onClick={submit}>
      {remove ? <Unlink size={15} /> : <Link2 size={16} />}{remove ? '确认解除' : '确认关联'}
    </button>
  </>}>
    <div className="issue-source-line">{sourceKey(source)}<strong className="truncate">{source.title}</strong></div>
    {remove ? <p className="source-confirm">确认解除与「{issueKey(remove.id)} · {remove.title}」的关联？缺陷和处理记录将保留。</p> : <>
      <div className="source-link-filters">
        <SearchInput value={query} onChange={search} className="source-search" placeholder="搜索缺陷编号或标题"
          autoFocus aria-label="搜索缺陷" />
        <select className="btn" value={state} onChange={e => filter(e.target.value)} aria-label="缺陷状态">
          <option value="">全部状态</option>
          {statesFor(project.workflow).map((name, index) => <option key={index} value={index}>{name}</option>)}
        </select>
      </div>
      <div className="source-candidates">
        {!rows.length && <div className="empty" role="status"><FileSearch />
          {candidates.length ? '没有匹配的缺陷' : '暂无可关联的缺陷'}
        </div>}
        {rows.slice(0, limit).map(i => {
          const checked = picked.includes(i.id)
          return <label key={i.id}>
            <input type="checkbox" checked={checked} disabled={busy || (!checked && selected.length >= 100)}
              onChange={() => select(checked ? picked.filter(id => id !== i.id) : [...selected.map(item => item.id), i.id])} />
            <span className="dim">{issueKey(i.id)}</span>
            <span className="truncate grow" title={i.title}>{i.title}</span>
            <Status value={i.state} />
          </label>
        })}
        {rows.length > limit && <button className="link" onClick={() => more(limit + 60)}>加载更多缺陷</button>}
      </div>
    </>}
  </Modal>
}
