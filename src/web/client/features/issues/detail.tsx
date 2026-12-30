import { lazy, Suspense, useLayoutEffect, useState, useRef } from 'react'
import { flushSync } from 'react-dom'
import {
  acceptanceState, actions, canMove, issueKey, moveBlocker, moveMessages, statesFor, transitionsFor,
} from '../../../../shared/workspace.mjs'
import { ArrowRight, AtSign, BellRing, ChevronLeft, ChevronRight, Link, MessagesSquare, Pencil, RotateCcw, Send, Star } from 'lucide-react'
import { sourceKey, sourceTypes } from '../../../../shared/defect-sources.mjs'
import { productModelText } from '../../../../shared/product-model.mjs'
import { canChat, canEditIssueForm, canIssue, canWriteIssues, issueFieldAction } from '../../../../shared/permissions.mjs'
import { assignmentFields } from '../../../../shared/transfer-presets.mjs'
import { OwnerPicker } from '../../ui/owner-picker'
import { relative, stamp } from '../../core/time'
import { targets, useApp, type Issue, type Review } from '../../core/workspace'
import { IconButton, Modal, Popup, SelectionGroup } from '../../ui/controls'
import { display, fields, Picker, Priority, Status } from '../../ui/issue-fields'
import { MemberMenu } from '../../ui/member-picker'
import { MemberAvatar } from '../../ui/people'
import { appendMention } from '../notifications/notifications.mjs'
import { Attachments, useAttachmentQueue, useIssueAttachments } from './attachments'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { Editor } from './editor'
import { DefectDetails } from './defect-fields'
import { ProductTraceDetails } from './product-trace'
import { DuplicateLinks } from './duplicate-merge'
import { SampleChangeDetails } from './sample-change'
import { PlanArchive, type PlanDraft } from './plan-archive'
import { modelLabel } from './product-model'

const ForwardIssue = lazy(() => import('../chat/forward-issue'))

function Neighbors({ id, review, busy, leave }: {
  id: number; review: Review; busy: boolean; leave: () => boolean
}) {
  const { issues, open } = useApp()
  const controls = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (!review.step || !controls.current) return
    const group = controls.current
    const button = group.querySelector<HTMLButtonElement>(review.step === 1 ? 'button:last-child' : 'button:first-child')
    ;(button && !button.disabled ? button : group).focus({ preventScroll: true })
  }, [review.step])
  // Keep the order from the original click: editing a record often changes its sort position.
  const visible = new Set(issues.map((issue) => issue.id))
  const ids = review.order.filter((item) => visible.has(item))
  const index = ids.indexOf(id)
  if (index < 0 || ids.length < 2) return null
  function visit(step: -1 | 1) {
    const target = ids[index + step]
    if (!busy && target && leave()) open(target, { ...review, order: ids, step })
  }
  return <span className="review-order" role="group" aria-label="连续查看缺陷" tabIndex={-1} ref={controls}
    onKeyDown={(e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      if (!e.repeat) visit(e.key === 'ArrowLeft' ? -1 : 1)
    }}>
    <IconButton icon={ChevronLeft} name="上一条缺陷" disabled={busy || !index} onClick={() => visit(-1)} />
    <small>{index + 1} / {ids.length}</small>
    <IconButton icon={ChevronRight} name="下一条缺陷" disabled={busy || index + 1 === ids.length} onClick={() => visit(1)} />
  </span>
}

export function Detail({ issue: i, close, review }: { issue: Issue; close: () => void; review?: Review }) {
  const { project, members, directory, user, change, toast, visitSource } = useApp()
  const commenting = canIssue(user, 'comment', i)
  const [edit, start] = useState<Issue>()
  const [plan, setPlan] = useState<PlanDraft>()
  const [tab, switchTo] = useState('全部动态')
  const [text, set] = useState('')
  const [sharing, share] = useState(false)
  const [sending, send] = useSubmission()
  const [moving, move] = useSubmission()
  const [merging, merge] = useSubmission()
  const content = useRef<HTMLTextAreaElement>(null)
  const queue = useAttachmentQueue(i)
  const attachments = useIssueAttachments(i)
  const hasComment = !!text.trim()
  const status = {
    busy: sending || moving || merging || !!queue.progress,
    attachments: queue.pending.length > 0,
    comment: hasComment,
  }
  usePageGuard(edit || plan ? undefined : status)
  const watching = i.followers.includes(user.id)
  const reporter = directory.find((m) => m.id === i.reporter)
  const legacy = (i.workflow ?? 'legacy') === 'legacy'
  const states = statesFor(i.workflow)
  const destinations = transitionsFor(i.workflow)[i.state] ?? []
  // Only the four-state workflow assigns meanings to the last two edges.
  const back = legacy ? destinations.at(-2) : undefined
  const forward = legacy ? destinations.slice(-1) : destinations
  const acceptLabel = i.workflow === 'kanban' ? '确认验收并发布' : '确认验收并关闭'
  const acceptanceBlocker = moveBlocker(i, acceptanceState, user)
  const history = i.history
    .filter((h) => tab === '全部动态' || (tab === '评论' ? !!h.text : !h.text))
    .slice()
    .reverse()
  function changeState(state: number) {
    if (!canMove(i, state, user)) return
    return move(async () => {
      await change({ kind: 'edit', targets: targets([i]), fields: { state } }, '状态已更新')
    })
  }
  function mention(name: string, dismiss: () => void) {
    dismiss()
    const input = content.current
    if (!input) return
    const { selectionStart, selectionEnd, maxLength } = input
    const prefix = appendMention(text.slice(0, selectionStart), name)
    const next = prefix + text.slice(selectionEnd)
    input.focus()
    if (next.length > maxLength) {
      toast(`无法提及成员，评论将超过 ${maxLength} 个字符`)
      return
    }
    // Commit the controlled value before positioning the caret.
    flushSync(() => set(next))
    input.setSelectionRange(prefix.length, prefix.length)
  }
  function comment() {
    if (!commenting || !hasComment) return
    return send(async () => {
      const result = await change({ kind: 'comment', targets: targets([i]), text }, '评论已发送')
      if (result === undefined) return
      set((current) => (current === text ? '' : current))
      switchTo('全部动态')
    })
  }
  if (edit) return <Editor existing={edit} background={status} close={() => start(undefined)} />
  return (
    <Modal
      drawer
      step={review?.step}
      title={
        <>
          <span className="review-key">{issueKey(i.id)}</span>
          {review && review.order.length > 1 && <Neighbors id={i.id} review={review}
            busy={status.busy || !!plan} leave={() => canDiscard(status)} />}
          <span className="grow" />
          <button
            className={'icon-btn' + (watching ? ' starred' : '')}
            title={watching ? '取消关注' : '关注缺陷'}
            aria-label={watching ? '取消关注' : '关注缺陷'}
            onClick={() =>
              change(
                { kind: 'watch', targets: targets([i]), watch: !watching },
                watching ? '已取消关注' : '已关注',
              )
            }
          >
            <Star size={17} fill={watching ? 'currentColor' : 'none'} />
          </button>
          <IconButton
            icon={Link}
            name="复制链接"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(location.href)
                toast('已复制缺陷链接')
              } catch {
                toast('复制失败，请从地址栏复制链接')
              }
            }}
          />
          {canEditIssueForm(user, i) && (
            <IconButton
              icon={Pencil}
              name="编辑缺陷"
              disabled={status.busy}
              onClick={() => start(i)}
            />
          )}
        </>
      }
      close={() => {
        if (canDiscard(status)) close()
      }}
      footer={commenting ? (
        <div className="comment-box">
          <textarea
            ref={content}
            maxLength={2000}
            value={text}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!e.repeat) comment()
              }
            }}
            placeholder="添加评论…"
          />
          <div>
            <Popup name="提及成员" tip="提及成员" className="icon-btn" wide={300} trigger={<AtSign size={18} />}>
              {(dismiss) => <MemberMenu name="成员" options={members} onChoose={({ name }) => mention(name, dismiss)} />}
            </Popup>
            <div className="grow" />
            <button
              className="btn primary"
              aria-label="发送评论"
              aria-busy={sending}
              disabled={!hasComment || sending}
              onClick={comment}
            >
              <Send size={14} />
              {sending ? '发送中…' : '发送评论'}
            </button>
          </div>
        </div>
      ) : hasComment && (
        <label className="field">
          只读权限，评论草稿未发送
          <textarea readOnly value={text} />
        </label>
      )}
    >
      <div className="detail-project-row">
        <div className="detail-project truncate" title={project.name}>{project.name}</div>
        {canChat(user, project.id) &&
          <button className="link" disabled={status.busy} onClick={() => share(true)}>
            <MessagesSquare size={15} />发送到会话
          </button>}
      </div>
      {sharing && <Suspense fallback={null}><ForwardIssue issue={i} close={() => share(false)} /></Suspense>}
      <h2 className="issue-title">{i.title}</h2>
      <div className="byline">
        <MemberAvatar member={reporter} size={20} />
        {reporter?.name ?? '成员 #' + i.reporter} 创建于 {stamp(i.created)}
      </div>
      {i.sourceIds?.map(id => {
        const item = project.defectSources?.find(row => row.id === id)
        return item && <button className="issue-source-line" key={id} disabled={status.busy}
          onClick={() => { if (canDiscard(status)) visitSource(i.project, id) }}>
          <Link size={15} />{sourceTypes[item.type].name} · {sourceKey(item)}
          <strong className="truncate grow" title={item.title}>{item.title}</strong><ChevronRight size={16} />
        </button>
      })}
      <DuplicateLinks issue={i} busy={status.busy} submit={merge} leave={() => canDiscard(status)} />
      <div className={legacy ? 'flow' : 'flow workflow-flow'}>
        <Status value={i.state} />
        <div className="flow-actions" role="group" aria-label="状态变更" aria-busy={moving}>
          {back !== undefined && canMove(i, back, user) && (
            <button className="btn" disabled={moving} onClick={() => changeState(back)}>
              <RotateCcw size={15} />
              {back === 0 ? '退回待处理' : '退回'}
            </button>
          )}
          {!editable ? <span className="access-level">只读</span> : forward.map((state) => {
            const accepting = state === acceptanceState
            const blocker = accepting ? acceptanceBlocker : moveBlocker(i, state, user)
            const label = legacy ? actions[i.state] : accepting ? acceptLabel : '转为' + states[state]
            return <button key={state} className={legacy || accepting ? 'btn primary' : 'btn'}
              disabled={moving || !!blocker} title={blocker ? moveMessages[blocker] : undefined}
              onClick={() => changeState(state)}>
              {label}<ArrowRight size={15} />
            </button>
          })}
        </div>
      </div>
      {editable && acceptanceBlocker === 'permission' && <small>{moveMessages.permission}</small>}
      <PlanArchive issue={i} draft={plan} setDraft={setPlan} background={status} canEdit={canIssue(user, 'archivePlan', i)}
        attachments={attachments} />
      <div className="properties">
        {i.transferDepartment && <div className="owner-department">转接部门<span>{i.transferDepartment}</span></div>}
        {(['priority', 'owner', 'module', 'version', 'environment'] as const).map((k) => (
          <div key={k}>
            {fields[k]}
            {k === 'owner' ? (
              <OwnerPicker issue={i} onChange={(ids, team) =>
                change({ kind: 'edit', targets: targets([i]), fields: assignmentFields(ids, project, team) }, '已更新负责人')} />
            ) : (
              <Picker field={k} value={i[k]} className="quick"
                readOnly={!canIssue(user, issueFieldAction(k), i)}
                trigger={k === 'priority' ? <Priority value={i.priority} full /> : display(k, i[k])}
                onChange={(v) =>
                  change({ kind: 'edit', targets: targets([i]), fields: { [k]: v } }, '已更新' + fields[k])
                }
              />
            )}
          </div>
        ))}
        <div className="model-property">
          产品型号
          <span>{modelLabel(productModelText(i.productModel))}</span>
        </div>
      </div>
      <ProductTraceDetails value={i} />
      {i.tags.length > 0 && (
        <div className="tags">
          {i.tags.map((t) => (
            <span key={t}>{display('tag', t)}</span>
          ))}
        </div>
      )}
      <h3>缺陷描述</h3>
      <p className="description">{i.description || '暂无描述'}</p>
      <DefectDetails value={i} />
      <SampleChangeDetails value={i.sampleChange} />
      <Attachments list={attachments} queue={queue} />
      <SelectionGroup className="tabs" aria-label="缺陷动态">
        {['全部动态', '评论', '变更记录'].map((t) => (
          <button key={t} aria-pressed={tab === t} className={tab === t ? 'active' : ''} onClick={() => switchTo(t)}>
            {t}
          </button>
        ))}
      </SelectionGroup>
      {!history.length && <div className="empty">暂无{tab}</div>}
      {history.map((h, j) => {
        const member = directory.find((m) => m.id === h.user)
        return (
          <div className="activity" key={j}>
            {h.wake ? <BellRing size={23} color="var(--blue)" /> : <MemberAvatar member={member} size={29} />}
            <div>
              <strong>{h.wake ? '系统提醒' : member?.name ?? '成员 #' + h.user}</strong> {h.action}
              <small title={stamp(h.time)}>{relative(h.time)}</small>
              {h.text && <p>{h.text}</p>}
            </div>
          </div>
        )
      })}
    </Modal>
  )
}
