import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowRight, CalendarClock, Check, ChevronDown, CircleCheck, CirclePause, CircleX, ClipboardCheck,
  FilePlus2, GitPullRequestArrow, History, Minus, PackageCheck, RotateCcw, Timer, Workflow, Wrench,
} from 'lucide-react'
import { acceptanceState, actions, canMove, moveBlocker, moveMessages, statesFor, suspensionState, transitionsFor } from '../../../../shared/workspace.mjs'
import { SuspensionInfo } from './suspension'
import { canAssignOwners, canIssue, canWriteIssues } from '../../../../shared/permissions.mjs'
import { assignedIds } from '../../../../shared/issue-owners.mjs'
import { stamp } from '../../core/time'
import { useApp, type Activity, type Issue } from '../../core/workspace'
import type { DraftStatus } from '../../core/draft-guard'
import { Status } from '../../ui/issue-fields'
import { Avatar } from '../../ui/people'
import { localDay } from '../today/tasks.mjs'
import { elapsed, ticketPath, ticketRecords } from './ticket-flow.mjs'
import { TicketHandoff } from './ticket-handoff'
import './ticket-progress.css'

type Path = ReturnType<typeof ticketPath>

function timeLabel(issue: Issue, path: Path, now: number) {
  const entered = path.find(step => step.phase === 'current')?.time
  if (entered == null) return '时间未知'
  return issue.state === acceptanceState ? '总耗时 ' + elapsed(issue.created, entered) : '停留 ' + elapsed(entered, now)
}

export function useTicketTime() {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

export function TicketIndicator({ issue, boardTime }: { issue: Issue; boardTime?: number }) {
  const board = boardTime !== undefined
  const path = ticketPath(issue)
  const duration = timeLabel(issue, path, boardTime ?? Date.now())
  const summary = path.filter(s => s.phase === 'done' || s.phase === 'current').map(s => s.label).join(' → ')
  return <span className={board ? 'ticket-indicator on-board' : 'ticket-indicator'}
    data-state={issue.state} title={summary + ' · ' + duration}>
    {!board && <Status value={issue.state} />}
    <span className="ticket-segments" aria-hidden="true">
      {path.map(step => <i key={step.id} data-phase={step.phase} />)}
    </span>
    {board && <small>{duration}</small>}
  </span>
}

function Milestones({ path }: { path: Path }) {
  return <ol className="ticket-path" aria-label="工单节点">
    {path.map(({ id, phase, time, label }) => {
      const current = phase === 'current'
      const Icon = phase === 'done' ? Check : phase === 'skipped' ? Minus :
        label === '挂起' ? CirclePause : [FilePlus2, Wrench, ClipboardCheck, CircleCheck, RotateCcw][id] ??
          (label === '已拒绝' ? CircleX : PackageCheck)
      const date = time == null ? null : new Date(time)
      const when = time == null ? '' : stamp(time)
      return <li data-phase={phase} key={id} title={when || undefined} aria-current={current ? 'step' : undefined}>
        <span><Icon size={15} strokeWidth={phase === 'done' ? 3 : 2} /></span>
        <b>{label}</b>
        <small>{date ? <><span>{localDay(date).slice(5).replace('-', '/')} </span>{date.toTimeString().slice(0, 5)}</> :
          phase === 'skipped' ? '未经过' : current ? '当前' : '待进入'}</small>
      </li>
    })}
  </ol>
}

function TicketLog({ issue, records }: { issue: Issue; records: Activity[] }) {
  const { directory } = useApp()
  const [limit, show] = useState(5)
  const start = Math.max(0, records.length - limit)
  const people = new Map(directory.map(m => [m.id, m]))
  const names = (ids: number[]) => ids.map(id => people.get(id)?.name ?? '成员 #' + id).join('、')
  const labels = statesFor(issue.workflow)
  return <>
    <ol className="ticket-log" aria-label="工单流转记录">
    {records.slice(start).map((event, offset) => {
      const index = start + offset
      const { user, time, fromState, toState, flowNote, flowOwners, flowDepartment, archivedPlan } = event
      const ownerChange = flowOwners ?? assignedIds(event)
      const title = !index ? '提交缺陷' : archivedPlan ? '提交验证方案 V' + archivedPlan.version :
        toState != null && fromState != null ? <>{labels[fromState]}<ArrowRight size={14} />{labels[toState]}</> :
          ownerChange.length ? '指派负责人' : flowOwners ? '取消指派' :
            flowDepartment != null ? '更新部门' : event.action
      return <li key={index}>
        <Avatar member={people.get(user)} size={25} />
        <div>
          <div className="ticket-event">
            <strong>{names([user])}</strong><span>{title}</span>
            <time>{stamp(time)}</time>
          </div>
          {!!ownerChange.length && <small>{index && !flowOwners ? '指派给' : '负责人'}：{names(ownerChange)}</small>}
          {flowDepartment != null && <small>部门：{flowDepartment || '未指定'}</small>}
          {flowOwners?.length === 0 && toState != null && <small>已取消指派</small>}
          {flowNote && <p>{flowNote}</p>}
        </div>
      </li>
    }).reverse()}
    </ol>
    {start > 0 && <button className="link ticket-older" onClick={() => show(limit + 10)}>
      <ChevronDown size={14} />更早的记录（{start}）
    </button>}
  </>
}

export function TicketProgress({ issue, status, moving, changeState, handling, handle }: {
  issue: Issue; status: DraftStatus; moving: boolean; changeState: (state: number) => void
  handling: boolean; handle: (open: boolean) => void
}) {
  const { user } = useApp()
  const [expanded, expand] = useState(false)
  const progress = useRef<HTMLElement>(null)
  const now = useTicketTime()
  const logId = useId()
  const { workflow, state, dueDate } = issue
  const editable = canWriteIssues(user, issue.project)
  const legacy = !workflow || workflow === 'legacy'
  const states = statesFor(workflow)
  const destinations = transitionsFor(workflow)[state] ?? []
  const suspended = suspensionState(workflow)
  const back = legacy ? destinations.filter(s => s !== suspended).at(-2) : undefined
  const forward = legacy ? destinations.slice(-1) : destinations
  const acceptLabel = workflow === 'kanban' ? '确认验收并发布' : '确认验收并关闭'
  const acceptanceBlocker = moveBlocker(issue, acceptanceState, user)
  const combined = canAssignOwners(user, issue) ||
    (canIssue(user, 'comment', issue) && destinations.some(s => canMove(issue, s, user)))
  const path = ticketPath(issue)
  const records = ticketRecords(issue)
  const latest = records.at(-1)
  const overdue = dueDate && dueDate < localDay(new Date(now))
  function advance(next: number) {
    // Keep the milestones in sight when a keyboard or mobile action was scrolled to the edge.
    progress.current?.scrollIntoView({ block: 'nearest' })
    changeState(next)
  }
  return <section ref={progress} className="ticket-progress" aria-label="工单进度">
    <div className="ticket-heading">
      <strong><Workflow size={16} />工单进度</strong>
      <div className="grow" />
      {combined && <button className="link" disabled={status.busy} onClick={() => handle(true)}>
        <GitPullRequestArrow size={14} />流转与指派
      </button>}
      <button className="link" aria-controls={logId} aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <History size={14} />流转记录 {records.length}<ChevronDown size={14} />
      </button>
    </div>
    <Milestones path={path} />
    <div className={legacy ? 'flow' : 'flow workflow-flow'}>
      <div className="ticket-current" aria-live="polite">
        <Status value={state} />
        <small><Timer size={14} />{timeLabel(issue, path, now)}</small>
      </div>
      <div className="flow-actions" role="group" aria-label="状态变更" aria-busy={moving}>
        {legacy && canMove(issue, suspended, user) && <button className="btn" disabled={moving}
          onClick={() => advance(suspended)}><CirclePause size={15} />转为挂起</button>}
        {back !== undefined && canMove(issue, back, user) && (
          <button className="btn" disabled={moving} onClick={() => advance(back)}>
            <RotateCcw size={15} />{back === 0 ? '退回待处理' : '退回'}
          </button>
        )}
        {!editable ? <span className="access-level">只读</span> : forward.map(s => {
          const accepting = s === acceptanceState
          const blocker = moveBlocker(issue, s, user)
          const label = legacy ? actions[state] : accepting ? acceptLabel : '转为' + states[s]
          const primary = legacy || (state === suspended && s === 1) ||
            (state !== suspended && accepting && !blocker) || (state < 2 && s === state + 1 && !!acceptanceBlocker)
          return <button key={s} className={primary ? 'btn primary' : 'btn'}
            disabled={moving || !!blocker} title={blocker ? moveMessages[blocker] : undefined}
            onClick={() => advance(s)}>
            {label}<ArrowRight size={15} />
          </button>
        })}
      </div>
    </div>
    {state === suspended && <SuspensionInfo issue={issue} background={status} now={now} />}
    {dueDate && state !== acceptanceState && <small className="ticket-due" data-late={overdue}>
      <CalendarClock size={14} />{overdue ? '已逾期 · ' : ''}{dueDate} 截止
    </small>}
    {editable && acceptanceBlocker === 'permission' && <small>{moveMessages.permission}</small>}
    {!expanded && latest?.flowNote && <button className="ticket-latest" onClick={() => expand(true)}>
      <span>流转说明</span><span className="truncate">{latest.flowNote}</span><ChevronDown size={14} />
    </button>}
    <div id={logId} hidden={!expanded}>
      {expanded && <TicketLog records={records} issue={issue} />}
    </div>
    {handling && <TicketHandoff issue={issue} background={status} close={saved => {
      handle(false)
      if (saved) expand(true)
    }} />}
  </section>
}
