import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ChevronRight, GitMerge, RotateCcw, Search, Undo2 } from 'lucide-react'
import { linkedTest, testLinksOf } from '../../../../shared/defect-fields.mjs'
import { canIssue, canManageDuplicate } from '../../../../shared/permissions.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { issueKey, modules, statesFor } from '../../../../shared/workspace.mjs'
import { versionsFor } from '../../../../shared/project-versions.mjs'
import { apiFetch } from '../../core/api'
import { useApp, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { duplicateOptions } from './duplicate-ranking.mjs'
import './duplicate-merge.css'

type Submit = (work: () => Promise<void>) => Promise<void>

export function DuplicateMark({ issue }: { issue: Issue }) {
  if (issue.duplicateOf) return <span className="dup-mark" title={'主缺陷 ' + issueKey(issue.duplicateOf)}>
    <GitMerge size={12} />重复
  </span>
  if (issue.duplicateSources?.length) return <span className="dup-mark primary-ref">
    <GitMerge size={12} />来源 {issue.duplicateSources.length}
  </span>
  return null
}

function Impact({ issue, label, files }: { issue: Issue; label: string; files?: number }) {
  const { directory, project } = useApp()
  const links = testLinksOf(issue)
  const names = (id: number) => directory.find((m) => m.id === id)?.name ?? '成员 #' + id
  return <section className="dup-side" aria-label={label}>
    <b>{label} · {issueKey(issue.id)}</b>
    <strong>{issue.title}</strong>
    <span>{statesFor(issue.workflow)[issue.state]} · P{issue.priority} · {modules[issue.module]} · {versionsFor(project.versionCatalog).items[issue.version]?.name}</span>
    <span>负责人：{issue.owner ? ownerIds(issue).map(names).join('、') : '未分配'}</span>
    <span>评论 {issue.history.filter((h) => h.text).length} · 附件 {files ?? '…'} · 关注 {issue.followers.length}</span>
    {!!issue.followers.length && <details>
      <summary>关注人</summary>{issue.followers.map(names).join('、')}
    </details>}
    {links.length ? <details open>
      <summary>测试关联 {links.length}</summary>
      {links.map((link, index) => {
        const { plan, item } = linkedTest(project.testPlans ?? [], link)
        return <div key={index}>
          {plan?.name ?? '计划 #' + link.planId}
          {link.caseId && ' / ' + (item?.code || '用例 #' + link.caseId)}
          {link.run && ' / 第 ' + link.run + ' 轮'}
        </div>
      })}
    </details> : <span>无测试关联</span>}
    {issue.description && <details><summary>缺陷描述</summary>{issue.description}</details>}
  </section>
}

async function attachmentCount(id: number, actor: number, signal: AbortSignal) {
  const response = await apiFetch('issues/' + id + '/attachments', {
    signal, headers: { 'X-Sib-Actor': String(actor) },
  })
  if (!response.ok) throw Error()
  const { attachments } = await response.json()
  if (!Array.isArray(attachments)) throw Error()
  return attachments.length
}

// Comments, files and watches are append-only changes outside the edit revision.
function comparisonKey(source: Issue, primary: Issue) {
  return JSON.stringify([source, primary].map((i) => [i.id, i.rev, i.history.length, i.followers]))
}

function Candidates({ source, query, search, select, close }: {
  source: Issue; query: string; search: (value: string) => void; select: (id: number) => void; close: () => void
}) {
  const { issues, user } = useApp()
  const [limit, more] = useState(8)
  const choices = useMemo(() => duplicateOptions(source, issues, user, query), [source, issues, user, query])
  return <Modal title="查找重复缺陷" close={close}>
    <div className="dup-origin">来源 {issueKey(source.id)} · {source.title}</div>
    <label className="dup-search">
      <Search size={16} />
      <input type="search" aria-label="查找主缺陷" placeholder="主缺陷编号或标题" value={query} maxLength={255}
        onChange={(e) => { search(e.target.value); more(8) }} />
    </label>
    <small aria-live="polite">{query.trim() ? '匹配结果' : '疑似重复'} · {choices.length}</small>
    {choices.slice(0, limit).map(({ issue, reasons }) =>
      <button className="dup-candidate" key={issue.id} onClick={() => select(issue.id)}>
        <span>
          <strong>{issueKey(issue.id)} · {issue.title}</strong>
          <small>{statesFor(issue.workflow)[issue.state]} · P{issue.priority}{reasons && ' · ' + reasons}</small>
        </span>
        <ChevronRight size={16} />
      </button>)}
    {choices.length > limit && <button className="link" onClick={() => more(limit + 8)}>更多候选</button>}
    {!choices.length && <p>{query.trim() ? '未找到有归并权限的主缺陷。' : '暂无相似候选，可按编号或标题查找。'}</p>}
  </Modal>
}

function Comparison({ source, primary, undo, busy, submit, back, close }: {
  source: Issue; primary: Issue; undo: boolean; busy: boolean; submit: Submit; back: () => void; close: () => void
}) {
  const { user, change } = useApp()
  const [base, setBase] = useState(() => comparisonKey(source, primary))
  const [problem, report] = useState('')
  const [files, setFiles] = useState<number[]>()
  const [retry, reload] = useState(0)
  const stale = base !== comparisonKey(source, primary)
  const grouped = Number(primary.state !== 3)
  const separate = grouped + Number(source.state !== 3)
  const risks = [
    source.state !== 3 && !grouped && '主缺陷状态为“' + statesFor(primary.workflow)[3] + '”',
    source.priority < primary.priority && '主缺陷优先级较低',
    source.version !== primary.version && '版本不同',
  ].filter(Boolean)
  const heading = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => heading.current?.focus(), [base])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    Promise.all([source.id, primary.id].map((id) => attachmentCount(id, user.id, signal)))
      .then((counts) => { if (!signal.aborted) setFiles(counts) })
      .catch(() => { if (!signal.aborted) report('附件数量读取失败，请重新比对。') })
    return () => controller.abort()
  }, [source.id, primary.id, user.id, retry])
  function refresh() {
    report('')
    setFiles(undefined)
    setBase(comparisonKey(source, primary))
    reload((n) => n + 1)
  }
  function confirm() {
    if (stale || busy || problem || !files) return
    return submit(async () => {
      let conflict = false
      const result = await change({
        kind: 'duplicate', action: undo ? 'undo' : 'merge',
        targets: [{ id: source.id, rev: source.rev }, { id: primary.id, rev: primary.rev }],
      }, undo ? '已撤销归并' : '已归并至 ' + issueKey(primary.id), () => { conflict = true })
      if (result !== undefined) close()
      else report(conflict ? '缺陷已更新，请重新比对。' : '未能确认提交结果，请核对最新关系后重试。')
    })
  }
  return <Modal title={undo ? '撤销归并' : '比对归并影响'} close={() => { if (!busy) close() }} footer={
    <>
      <button className="btn" disabled={busy} onClick={back}>
        {!undo && <ArrowLeft size={15} />}{undo ? '取消' : '重选'}
      </button>
      {(stale || problem) && !busy
        ? <button className="btn" onClick={refresh}><RotateCcw size={15} />重新比对</button>
        : <button className="btn primary" disabled={busy || !files} onClick={confirm}>
          {undo ? <Undo2 size={15} /> : <GitMerge size={15} />}
          {busy ? '提交中…' : undo ? '确认撤销' : '确认归并'}
        </button>}
    </>
  }>
    <div className="dup-impact" tabIndex={-1} ref={heading}>
      <strong>两项开放数：{undo ? grouped : separate} → {undo ? separate : grouped}</strong>
      {undo ? '仅移除重复标记和主项回链。双方后续修改保留，来源按当前状态独立计数。'
        : '来源将标记为重复，不再独立计入开放数。双方状态、评论、附件、关注人和测试关联都留在原单。'}
    </div>
    {!undo && !!risks.length && <p className="warning">{risks.join('，')}。归并后按主缺陷评估风险。</p>}
    {!busy && (stale || problem) && <p className="warning" role="alert">
      {stale ? '比对期间内容已更新，请重新比对。' : problem}
    </p>}
    <div className="dup-comparison">
      <Impact issue={source} label="来源缺陷" files={files?.[0]} />
      <Impact issue={primary} label="主缺陷" files={files?.[1]} />
    </div>
  </Modal>
}

export function DuplicateLinks({ issue, busy, submit, leave }: {
  issue: Issue; busy: boolean; submit: Submit; leave: () => boolean
}) {
  const { issues, user, open } = useApp()
  const [draft, setDraft] = useState<{ undo: boolean; primary?: number }>()
  const [query, search] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const restore = useRef(false)
  const referenced = issue.duplicateOf || issue.duplicateSources?.length || draft?.primary
  const byId = useMemo(() => {
    if (!referenced) return
    return new Map(issues.filter((i) => i.project === issue.project).map((i) => [i.id, i]))
  }, [issues, issue.project, referenced])
  const primary = issue.duplicateOf && byId?.get(issue.duplicateOf)
  const selected = draft?.primary && byId?.get(draft.primary)
  const sources = issue.duplicateSources ?? []
  const available = !sources.length && canIssue(user, 'duplicate', issue) && (!issue.duplicateOf ||
    (primary && primary.duplicateSources?.includes(issue.id) && canManageDuplicate(user, issue, primary)))
  useLayoutEffect(() => {
    if (draft || busy || !restore.current) return
    restore.current = false
    trigger.current?.focus({ preventScroll: true })
  }, [draft, busy])
  function close() {
    restore.current = true
    setDraft(undefined)
    search('')
  }
  function link(target: Issue | undefined, label: string) {
    if (!target) return <span>{label}不可用</span>
    return <button className="dup-jump" disabled={busy} onClick={() => { if (leave()) open(target.id) }}>
      <span>{label} {issueKey(target.id)} · {target.title}</span><ChevronRight size={15} />
    </button>
  }
  function dialog() {
    if (!draft) return
    const valid = available && (draft.undo ? draft.primary === issue.duplicateOf : !issue.duplicateOf)
    if (valid && !draft.primary) return <Candidates source={issue} query={query} search={search}
      select={(primary) => setDraft({ primary, undo: false })} close={close} />
    if (valid && selected && !selected.duplicateOf && canManageDuplicate(user, issue, selected)) {
      return <Comparison source={issue} primary={selected} undo={draft.undo} busy={busy} submit={submit}
        back={draft.undo ? close : () => setDraft({ undo: false })} close={close} />
    }
    return <Modal title="归并关系" close={() => { if (!busy) close() }}>
      <p role="status">{busy ? '正在同步归并结果…' : '权限或归并关系已变化，请关闭后重新查看。'}</p>
    </Modal>
  }
  if (!available && !referenced && !draft) return null
  return <div className="dup-links">
    {issue.duplicateOf && <div className="dup-reference">
      <DuplicateMark issue={issue} />{link(primary || undefined, '主缺陷')}
    </div>}
    {!!sources.length && <details>
      <summary>归并来源 · {sources.length}</summary>
      {sources.map((id) => {
        const row = byId?.get(id)
        return <div key={id}>{link(row?.duplicateOf === issue.id ? row : undefined, '来源')}</div>
      })}
    </details>}
    {available && <button className="link" ref={trigger} disabled={busy}
      onClick={() => setDraft({ undo: !!issue.duplicateOf, primary: issue.duplicateOf })}>
      {issue.duplicateOf ? <><Undo2 size={14} />撤销归并</> : <><GitMerge size={14} />查找重复缺陷</>}
    </button>}
    {draft && createPortal(<div onPaste={(e) => e.stopPropagation()}>{dialog()}</div>, document.body)}
  </div>
}
