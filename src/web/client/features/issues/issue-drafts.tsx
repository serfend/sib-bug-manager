import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronUp, FilePenLine, Paperclip, RotateCcw, Save, Trash2 } from 'lucide-react'
import { sameTestLink, testLinksOf } from '../../../../shared/defect-fields.mjs'
import { storageKey } from '../../core/api'
import { canDiscard, useSubmission, type DraftStatus } from '../../core/draft-guard'
import { relative, stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import {
  deleteDraft, DraftConflict, draftScope, listDrafts, readableDraft, restoreSource, saveDraft,
  type DraftContent, type SavedDraft,
} from './draft-store.mjs'
import './issue-drafts.css'

export function useIssueDrafts(enabled: boolean, content: DraftContent, apply: (next: DraftContent) => void, sourceId?: number) {
  const { project, user, toast } = useApp()
  const scope = storageKey(draftScope(user.id, project.id) + (sourceId ? ':source:' + sourceId : ''))
  const [rows, list] = useState<SavedDraft[]>([])
  const [active, select] = useState<SavedDraft>()
  const [problem, report] = useState('')
  const [revision, refresh] = useState(0)
  const [loading, load] = useState(true)
  const [busy, run] = useSubmission()

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    load(true)
    listDrafts(scope).then((items) => {
      if (!cancelled) list(items)
    }).catch(() => {
      if (!cancelled) report('无法读取本机草稿，请检查浏览器的存储权限。')
    }).finally(() => {
      if (!cancelled) load(false)
    })
    return () => { cancelled = true }
  }, [enabled, scope, revision])

  function retry() {
    report('')
    refresh((n) => n + 1)
  }

  function failed(error: unknown, action: string, row?: SavedDraft) {
    let text = '草稿' + action + '失败，请检查本机存储权限和可用空间。'
    if (error instanceof DraftConflict) {
      if (row?.id === active?.id) select(undefined)
      refresh((n) => n + 1)
      text = '草稿已在其他窗口更新或删除，当前内容可另存为新草稿。'
    } else if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      text = '本机存储空间不足，草稿未保存。请释放空间或减少附件。'
    }
    report(text)
    toast(text)
  }

  function save() {
    if (!enabled || loading) return
    return run(async () => {
      try {
        const row = await saveDraft(scope, content, active)
        list((items) => [row, ...items.filter((item) => item.id !== row.id)])
        // Keep the original File identities for comparison until a draft is restored.
        select({ ...row, pending: content.pending })
        report('')
        toast('草稿已保存到本机')
      } catch (error) {
        failed(error, '保存', active)
      }
    })
  }

  function restore(row: SavedDraft, status: DraftStatus) {
    if (!enabled || row.scope !== scope || !readableDraft(row) || !canDiscard(status)) return false
    const source = restoreSource(project, row)
    if (!source && !window.confirm('原执行记录已变更或不可用。移除该关联和勾选的执行附件，仅恢复其余内容吗？'))
      return false
    const { draft, pending, selected } = row
    if (source) apply({ ...source, draft, pending, selected })
    else apply({
      draft: { ...draft, testLinks: testLinksOf(draft).filter((link) => !sameTestLink(link, row.link)) },
      pending, selected: [],
    })
    select(row)
    report('')
    toast(source ? '已恢复草稿' : '已恢复草稿，原执行来源已移除')
    return true
  }

  function forget(row: SavedDraft) {
    list((items) => items.filter((item) => item.id !== row.id))
    if (active?.id === row.id) select(undefined)
    report('')
  }

  function remove(row: SavedDraft) {
    if (!enabled || row.scope !== scope ||
      !window.confirm('确定删除这份本机草稿及其附件吗？当前表单内容将保留。')) return
    return run(async () => {
      try {
        await deleteDraft(scope, row)
        forget(row)
        toast('已删除草稿')
      } catch (error) {
        failed(error, '删除', row)
      }
    })
  }

  async function created() {
    if (!active) return
    select(undefined)
    try {
      await deleteDraft(scope, active)
      forget(active)
    } catch (error) {
      refresh((n) => n + 1)
      return error instanceof DraftConflict ? '缺陷已创建，本机草稿已在其他窗口变更。' :
        '缺陷已创建，本机草稿清理失败，请手动删除。'
    }
  }

  return { rows, active, problem, loading, busy, retry, save, restore, remove, created }
}

type Drafts = ReturnType<typeof useIssueDrafts>

export function DraftSave({ drafts, status, hasSource }: {
  drafts: Drafts; status: DraftStatus; hasSource: boolean
}) {
  const clean = !status.modified && !status.attachments
  const saved = drafts.active && clean
  return <button type="button" className="btn issue-draft-save" aria-label="保存草稿"
    title="仅保存在本机，包含待上传附件"
    disabled={status.busy || drafts.loading || (clean && (!!drafts.active || !hasSource))} onClick={drafts.save}>
    {saved ? <Check size={15} /> : <Save size={15} />}
    {saved ? '已保存' : '保存草稿'}
  </button>
}

export function DraftNotice({ drafts, status }: { drafts: Drafts; status: DraftStatus }) {
  const [expanded, expand] = useState(false)
  const { rows, active, problem, loading } = drafts
  if (!rows.length && !problem) return null
  const disabled = status.busy || loading
  const first = rows.find((row) => row.id === active?.id) ?? rows[0]
  const shown = expanded ? [first, ...rows.filter((row) => row !== first)] : [first]
  return <section className="issue-drafts" aria-label="本机草稿">
    {problem && <div role="alert" className="issue-draft-error">
      <span className="grow">{problem}</span>
      <button type="button" className="link" disabled={disabled} onClick={drafts.retry}>重新读取</button>
    </div>}
    {!!rows.length && <div className="issue-draft-list">
      {shown.map((row, i) => {
        const current = row.id === active?.id
        const valid = readableDraft(row)
        const count = valid ? row.pending.length + row.selected.length : 0
        const title = valid ? row.draft.title.trim() || row.draft.description.trim().slice(0, 120) ||
          row.pending[0]?.file.name || row.selected[0]?.name || '未命名草稿' : '草稿数据损坏'
        return <div className="issue-draft-row" role="group" aria-label={title} key={row.id}>
          {i === 0 && rows.length > 1 ?
            <button type="button" className="link" disabled={disabled} aria-expanded={expanded}
              onClick={() => expand(!expanded)}>
              本机草稿 {rows.length}{expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button> :
            <span className="issue-draft-label"><FilePenLine size={15} />{i === 0 && '本机草稿'}</span>}
          <span className="grow truncate" title={title}>{title}</span>
          {count > 0 && <small title="待上传附件和执行副本"><Paperclip size={13} />{count}</small>}
          <small className="issue-draft-time" title={stamp(row.updated)}>{relative(row.updated)}</small>
          {current && !status.modified && !status.attachments ? <span className="dim">已保存</span> :
            <button type="button" className="link" disabled={disabled || !valid}
              onClick={() => { if (drafts.restore(row, status)) expand(false) }}>
              <RotateCcw size={14} />恢复草稿
            </button>}
          <IconButton name="删除草稿" icon={Trash2} disabled={disabled} onClick={() => drafts.remove(row)} />
        </div>
      })}
    </div>}
  </section>
}
