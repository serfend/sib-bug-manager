import { useState } from 'react'
import { LockKeyhole, Repeat2, Trash2 } from 'lucide-react'
import { maxDate, minDate, repeatLabels, scheduleError, scheduleLimits, type SavedSchedule, type Schedule } from '../../../../shared/calendar.mjs'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { Modal } from '../../ui/controls'
import { addMonths, clampDay } from './model.mjs'
import type { SaveSchedule } from './use-schedules'

export type Draft = { event: Schedule; original?: SavedSchedule }

export function newSchedule(startDate: string, endDate = startDate, startTime = '', endTime = ''): Draft {
  return { event: { title: '', location: '', notes: '', startDate, endDate, startTime, endTime, repeat: 'none', until: '' } }
}

export function ScheduleEditor({ draft, save, close }: { draft: Draft; save: SaveSchedule; close: () => void }) {
  const { original } = draft
  const series = original && original.repeat !== 'none'
  const [event, setEvent] = useState(draft.event)
  const [times, setTimes] = useState({ startTime: '09:00', endTime: '10:00' })
  const [allDay, setAllDay] = useState(!event.startTime)
  const [error, setError] = useState('')
  const [deleting, confirm] = useState(false)
  const [busy, run] = useSubmission()
  const status = { busy, modified: event !== draft.event }
  usePageGuard(status)
  const cancel = () => { if (canDiscard(status)) close() }
  function edit(patch: Partial<Schedule>) {
    setError('')
    setEvent({ ...event, ...patch })
  }
  function submit() {
    const message = !deleting && scheduleError(event)
    if (message) return setError(message)
    void run(async () => {
      try {
        await save(event, original, deleting)
      } catch (e) {
        setError(e instanceof Error && !(e instanceof TypeError) ? e.message : '日程保存失败，请检查网络后重试')
      }
    })
  }
  return <Modal title={deleting ? '删除日程' : series ? '编辑重复日程' : original ? '编辑日程' : '新建日程'}
    close={deleting ? () => { if (!busy) confirm(false) } : cancel}
    footer={<>
      {original && !deleting && <button className="cal-remove" disabled={busy} onClick={() => { setError(''); confirm(true) }}>
        <Trash2 size={15} />删除日程
      </button>}
      <button className="btn" disabled={busy} onClick={() => deleting ? confirm(false) : cancel()}>取消</button>
      <button className={'btn ' + (deleting ? 'cal-danger' : 'primary')} type="submit" form="schedule-editor" disabled={busy}>
        {deleting ? '确认删除' : busy ? '保存中' : '保存日程'}
      </button>
    </>}>
    <form id="schedule-editor" onSubmit={e => { e.preventDefault(); submit() }} noValidate>
      {deleting ? <div className="cal-confirm">确定删除{series ? '整个系列的' : ''}日程「{original?.title}」吗？删除后无法恢复。</div> :
        <fieldset disabled={busy}>
          <label className="field">日程标题
            <input placeholder="添加标题" value={event.title} required maxLength={scheduleLimits.title}
              onChange={e => edit({ title: e.target.value })} />
          </label>
          <div className="cal-editor-options">
            <label><input type="checkbox" checked={allDay} onChange={() => {
              if (!allDay) setTimes({ startTime: event.startTime, endTime: event.endTime })
              edit(allDay ? times : { startTime: '', endTime: '' })
              setAllDay(!allDay)
            }} />全天</label>
            <span><LockKeyhole size={13} />仅自己可见</span>
          </div>
          <div className="form-grid">
            <label className="field">开始日期
              <input type="date" value={event.startDate} min={minDate} max={maxDate}
                onChange={e => {
                  const startDate = e.target.value
                  edit({ startDate, ...(event.endDate === event.startDate || event.endDate < startDate ? { endDate: startDate } : {}) })
                }} />
            </label>
            <label className="field">结束日期
              <input type="date" value={event.endDate} min={event.startDate || minDate} max={maxDate}
                onChange={e => edit({ endDate: e.target.value })} />
            </label>
            {!allDay && <>
              <label className="field">开始时间
                <input type="time" value={event.startTime} onChange={e => edit({ startTime: e.target.value })} />
              </label>
              <label className="field">结束时间
                <input type="time" value={event.endTime} onChange={e => edit({ endTime: e.target.value })} />
              </label>
            </>}
            <label className="field">重复
              <select value={event.repeat} onChange={e => {
                const repeat = e.target.value as Schedule['repeat']
                const until = event.until || clampDay(addMonths(event.startDate || draft.event.startDate, 3))
                edit({ repeat, until: repeat === 'none' ? '' : until })
              }}>
                {Object.entries(repeatLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            {event.repeat !== 'none' && <label className="field">重复截止日
              <input type="date" min={event.startDate || minDate} max={maxDate} value={event.until}
                onChange={e => edit({ until: e.target.value })} />
            </label>}
          </div>
          {series && <div className="cal-series"><Repeat2 size={14} />修改将应用到整个系列</div>}
          <label className="field">地点
            <input placeholder="添加地点" value={event.location} maxLength={scheduleLimits.location}
              onChange={e => edit({ location: e.target.value })} />
          </label>
          <label className="field">备注
            <textarea placeholder="添加备注" rows={3} value={event.notes} maxLength={scheduleLimits.notes}
              onChange={e => edit({ notes: e.target.value })} />
          </label>
        </fieldset>}
      {error && <div className="cal-error" role="alert">{error}</div>}
    </form>
  </Modal>
}
