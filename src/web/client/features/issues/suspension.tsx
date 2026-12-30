import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, BellOff, CalendarClock, Check, Plus, RotateCcw, Settings2, X } from 'lucide-react'
import { canIssue } from '../../../../shared/permissions.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { defaultReminderDays, lastReminderDay, maxReminders, reminderError, reminderTime } from '../../../../shared/suspension.mjs'
import { canDiscard, usePageGuard, useSubmission, type DraftStatus } from '../../core/draft-guard'
import { targets, useApp, type Issue } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import './suspension.css'

const date = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

export function ReminderFields({ days, update, since, now, owner }: {
  days: number[]; update: (days: number[]) => void; since: number; now: number; owner: boolean
}) {
  const error = reminderError(days, since, now)
  const defaults = defaultReminderDays.filter(day => reminderTime(since, day) > now)
  const next = Math.max(Math.floor((now - since) / 86400000) + 1, (days.at(-1) || 0) + 7)
  return <div className="wake-fields">
    <div className="wake-head">
      <strong><Bell size={16} />挂起提醒</strong>
      <label><input type="checkbox" role="switch" aria-label="启用挂起提醒" checked={days.length > 0}
        onChange={e => update(e.target.checked ? defaults.length ? defaults : [next] : [])} />{days.length ? '已开启' : '已关闭'}</label>
    </div>
    {!!days.length && <>
      <div className="wake-hint">从挂起时间起算，到期通过消息中心提醒{owner ? '当前负责人' : '创建人（未分配）'}。</div>
      {days.map((day, index) => <div className="wake-row" key={index}>
        <label>第<input type="number" inputMode="numeric" min={1} max={lastReminderDay} step={1}
          aria-label={'第 ' + (index + 1) + ' 次提醒天数'} value={day || ''}
          onChange={e => update(days.map((n, i) => i === index ? Number(e.target.value) : n))} />天</label>
        <span><CalendarClock size={14} />{day > 0 && day <= lastReminderDay && Number.isInteger(day)
          ? date.format(reminderTime(since, day)) : '待设置'}</span>
        <IconButton name={'移除第 ' + (index + 1) + ' 次提醒'} icon={X}
          onClick={() => update(days.filter((_, i) => i !== index))} />
      </div>)}
      {error && <div role="alert" className="wake-error">{error}</div>}
      <div className="wake-tools">
        <button type="button" className="link" disabled={days.length >= maxReminders || next > lastReminderDay}
          onClick={() => update([...days, next])}><Plus size={15} />添加提醒</button>
        {!!defaults.length && <button type="button" className="link" onClick={() => update(defaults)}>
          <RotateCcw size={13} />恢复默认</button>}
      </div>
    </>}
    <div className="wake-hint">{days.length ? '恢复处理或离开挂起状态后，剩余提醒自动取消。' : '工单保持挂起，不再发送定时提醒。'}</div>
  </div>
}

function ReminderDialog({ issue, background, close, now }: {
  issue: Issue; background: DraftStatus; close: () => void; now: number
}) {
  const { change } = useApp()
  const [base] = useState(issue)
  const [days, update] = useState(base.suspension?.pending ?? [...defaultReminderDays])
  const [busy, run] = useSubmission()
  const [rejected, reject] = useState(false)
  const since = base.suspension?.since ?? now
  const conflict = rejected || issue.rev !== base.rev || issue.suspension?.sent.length !== base.suspension?.sent.length
  const modified = days.join() !== base.suspension?.pending.join()
  usePageGuard({ ...background, modified: modified || background.modified, busy: busy || background.busy })
  const dismiss = () => { if (canDiscard({ modified, busy })) close() }
  const save = () => run(async () => {
    const result = await change({ kind: 'edit', targets: targets([base]), fields: {}, reminderDays: days },
      days.length ? '已更新挂起提醒' : '已关闭挂起提醒', () => reject(true))
    if (result !== undefined) close()
  })
  return createPortal(<Modal small title="设置挂起提醒" close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className="btn primary" disabled={busy || conflict || !modified || !!reminderError(days, since, now)}
      onClick={save}><Check size={16} />保存提醒</button>
  </>}>
    <div className="wake-subject"><small>{issueKey(base.id)}</small><strong>{base.title}</strong>
      {base.suspension && <small>挂起于 {date.format(since)}</small>}
    </div>
    {conflict && <div role="alert" className="warning">工单或提醒已更新，请关闭后重新设置。</div>}
    <fieldset className="ticket-form" disabled={busy || conflict}>
      <ReminderFields days={days} update={update} since={since} now={now} owner={!!base.owner} />
    </fieldset>
  </Modal>, document.body)
}

export function SuspensionInfo({ issue, background, now }: { issue: Issue; background: DraftStatus; now: number }) {
  const { user } = useApp()
  const [editing, edit] = useState(false)
  const plan = issue.suspension
  return <div className="wake-info">
    <div className="wake-head">
      <strong>{plan?.next ? <Bell size={15} /> : <BellOff size={15} />}挂起提醒</strong>
      {canIssue(user, 'suspend', issue) && !issue.duplicateOf &&
        <button className="link" disabled={background.busy} onClick={() => edit(true)}><Settings2 size={14} />设置提醒</button>}
    </div>
    {issue.duplicateOf ? '已归并，暂停提醒' : plan?.next
      ? <div>下次提醒：{date.format(plan.next)} · {issue.owner ? '负责人' : '创建人'}</div>
      : !plan ? '未设置提醒' : plan.sent.length ? '没有待发送的提醒' : '提醒已关闭'}
    {plan && <div className="wake-dates">
      {plan.sent.map(day => <span key={day} className="wake-sent"><Check size={12} />第 {day} 天已提醒</span>)}
      {plan.pending.map(day => <span key={day} title={date.format(reminderTime(plan.since, day))}>第 {day} 天</span>)}
    </div>}
    {editing && <ReminderDialog issue={issue} now={now} background={background} close={() => edit(false)} />}
  </div>
}
