import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, GitPullRequestArrow } from 'lucide-react'
import { canAssignOwners, canIssue } from '../../../../shared/permissions.mjs'
import { ownerFields, ownerIds, sameOwners } from '../../../../shared/issue-owners.mjs'
import { assignmentFields } from '../../../../shared/transfer-presets.mjs'
import { canMove, flowNoteLimit, issueKey, statesFor, suspensionState, transitionsFor } from '../../../../shared/workspace.mjs'
import { defaultReminderDays, reminderError } from '../../../../shared/suspension.mjs'
import { ReminderFields } from './suspension'
import { targets, useApp, type Issue } from '../../core/workspace'
import { canDiscard, usePageGuard, useSubmission, type DraftStatus } from '../../core/draft-guard'
import { Modal } from '../../ui/controls'
import { Status } from '../../ui/issue-fields'
import { OwnerPicker } from '../../ui/owner-picker'
import { IssueOwners } from '../../ui/people'

export function TicketHandoff({ issue, background, close }: {
  issue: Issue; background: DraftStatus; close: (saved?: boolean) => void
}) {
  const { user, change, project } = useApp()
  const [base, reset] = useState(issue)
  const [state, choose] = useState(base.state)
  const [days, setDays] = useState([...defaultReminderDays])
  const [now] = useState(Date.now)
  const [ids, assign] = useState(ownerIds(base))
  const [team, transfer] = useState<string>()
  const [note, write] = useState('')
  const [busy, submit] = useSubmission()
  const [rejected, reject] = useState(false)
  const conflict = rejected || base.rev !== issue.rev
  const editable = canAssignOwners(user, base)
  const canNote = canIssue(user, 'comment', base)
  const states = statesFor(base.workflow)
  const choices = transitionsFor(base.workflow)[base.state].filter(s => canMove(base, s, user))
  const moving = state !== base.state
  const suspending = moving && state === suspensionState(base.workflow)
  const gsx = project.defectProfile === 'gsx'
  const original = (gsx ? base.department : base.transferDepartment) ?? ''
  const reassigned = !sameOwners(ids, ownerIds(base))
  const department = gsx ? team || original : team ?? (reassigned ? '' : original)
  const assigning = reassigned || department !== original
  const modified = moving || assigning || !!note.trim()
  const disabled = busy || conflict || (!moving && !assigning) || (moving && !choices.includes(state)) ||
    (assigning && !editable) || (!!note.trim() && !canNote) || (suspending && !!reminderError(days, now, now))
  usePageGuard({ ...background, busy: background.busy || busy, modified: modified || background.modified })
  function dismiss() {
    if (canDiscard({ busy, modified })) close()
  }
  function save() {
    if (disabled) return
    return submit(async () => {
      const fields = { ...(moving && { state }), ...(assigning && assignmentFields(ids, project, team)) }
      const result = await change({
        kind: 'edit', targets: targets([base]), fields, flowNote: note.trim() || undefined,
        ...(suspending && { reminderDays: days }),
      }, '工单已流转', () => reject(true))
      if (result !== undefined) close(true)
    })
  }
  return createPortal(
    <Modal small title={<><GitPullRequestArrow size={18} />工单流转</>} close={dismiss} footer={<>
      <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
      <button className="btn primary" disabled={disabled} onClick={save} aria-busy={busy}>
        {busy ? '提交中…' : '确认流转'}<ArrowRight size={15} />
      </button>
    </>}>
      <div className="ticket-subject"><small>{issueKey(base.id)}</small>{base.title}</div>
      {conflict && !busy && <div role="alert" className="warning">
        工单已更新，请重新选择状态和负责人。流转说明已保留。
        {issue.rev !== base.rev && <button className="link" onClick={() => {
          reset(issue); choose(issue.state); assign(ownerIds(issue)); transfer(undefined); reject(false)
        }}>载入最新工单</button>}
      </div>}
      <fieldset disabled={busy || conflict} className="ticket-form">
        <label className="field">流转状态
          <span className="ticket-destination">
            <Status value={base.state} /><ArrowRight size={16} />
            <select aria-label="流转状态" value={state} onChange={e => choose(Number(e.target.value))}>
              <option value={base.state}>保持当前状态</option>
              {choices.map(s => <option value={s} key={s}>{states[s]}</option>)}
            </select>
          </span>
        </label>
        <div className="field">负责人
          {editable ? <OwnerPicker issue={base} draft={{ ...base, ...ownerFields(ids) }}
            onChange={(next, target) => { assign(next); transfer(target) }} />
            : <IssueOwners issue={base} full />}
          {(department || original) && <small>{gsx ? '处理部门' : '转接部门'}：{department || '未指定'}</small>}
          {state === 1 && !ids.length && <small>开始处理后由{user.name}领取</small>}
        </div>
        {suspending && <ReminderFields days={days} update={setDays} since={now} now={now} owner={!!ids.length} />}
        {(canNote || note) && <label className="field">
          <span>流转说明 <small>（可选）</small></span>
          <textarea rows={4} aria-label="流转说明" value={note} onChange={e => write(e.target.value)}
            readOnly={!canNote} maxLength={flowNoteLimit} placeholder="处理结果、退回原因或交接事项" />
          <small>{note.length} / {flowNoteLimit}</small>
        </label>}
      </fieldset>
    </Modal>, document.body,
  )
}
