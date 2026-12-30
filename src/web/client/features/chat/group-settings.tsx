import { useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { LockKeyhole, RotateCcw, UsersRound } from 'lucide-react'
import { cardLimit, defaultNotifications, remarkLimit } from '../../../../shared/chat-members.mjs'
import type { ChatProfile, ChatRoom, GroupDelivery } from '../../../../shared/chat-types'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { RoomAvatar } from './inbox'
import { flags, modes, policyMode, setPolicyMode } from './group-policy'
import './contact-profile.css'
import './group-settings.css'

function NameField({ personal, original, avatar, value, change, disabled }: {
  personal?: boolean; original: string; avatar: ReactNode; value: string
  change: (value: string) => void; disabled: boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const limit = personal ? remarkLimit : cardLimit
  return <div className="field">
    <div className="group-setting-label">
      <label htmlFor={id}>{personal ? '群聊备注' : '我的群昵称'}</label>
      <small id={id + '-scope'}>{personal ? <LockKeyhole size={13} /> : <UsersRound size={14} />}
        {personal ? '仅自己可见' : '群内可见'}</small>
    </div>
    <div className="group-setting-input">
      <input id={id} ref={input} aria-describedby={id + '-scope ' + id + '-original'} maxLength={limit} autoComplete="off"
        placeholder={personal ? '默认使用原群名' : '默认使用账号姓名'} disabled={disabled}
        value={value} onChange={(e) => change(e.target.value)} />
      <div>
        {value && <IconButton name={personal ? '恢复原群名' : '恢复账号姓名'} icon={RotateCcw}
          disabled={disabled} onClick={() => { change(''); input.current?.focus() }} />}
        <small>{value.length}/{limit}</small>
      </div>
    </div>
    <div className="group-setting-original" id={id + '-original'}>
      {avatar}<span className="truncate" title={original}>{personal ? '原群名' : '账号姓名'}：{original}</span>
    </div>
  </div>
}

export function GroupSettings({ room, delivery, notificationsOnly, writable, save, close }: {
  delivery: GroupDelivery; notificationsOnly?: boolean
  room: ChatRoom; writable: boolean; save: (changes: ChatProfile) => Promise<void>; close: () => void
}) {
  const { user } = useApp()
  const form = useId()
  const [draft, edit] = useState<ChatProfile>({})
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const remark = room.remark ?? ''
  const nickname = room.cards?.[user.id] ?? ''
  const current = draft.delivery ?? delivery
  const mode = policyMode(current)
  const original = room.notifications ?? defaultNotifications
  const notifications = draft.notifications ?? original
  const changes: ChatProfile = {}
  if (draft.remark !== undefined && draft.remark.trim() !== remark) changes.remark = draft.remark.trim()
  if (writable && draft.nickname !== undefined && draft.nickname.trim() !== nickname) changes.nickname = draft.nickname.trim()
  if (flags.some(([key]) => notifications[key] !== original[key])) changes.notifications = notifications
  if (current.mode !== delivery.mode || current.folded !== delivery.folded || (changes.notifications && !room.delivery)) {
    changes.delivery = current
  }
  const disabled = busy || !Object.keys(changes).length
  function update(change: ChatProfile) {
    edit({ ...draft, ...change })
    report('')
  }
  async function submit() {
    if (disabled) return
    wait(true)
    try {
      await save(changes)
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  return createPortal(<Modal small title={notificationsOnly ? '群通知设置' : '群聊设置'} close={() => !busy && close()} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary" form={form} type="submit" disabled={disabled}>{busy ? '保存中…' : '保存'}</button>
  </>}>
    <form id={form} className="group-settings" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      {notificationsOnly ? <div className="group-settings-room">
        <RoomAvatar room={room} size={34} /><strong className="truncate">{room.remark || room.name}</strong>
      </div> : <div className="group-setting-names">
        <NameField personal original={room.name} avatar={<RoomAvatar room={room} size={20} />}
          value={draft.remark ?? remark} change={(remark) => update({ remark })} disabled={busy} />
        <NameField original={user.name} avatar={<Avatar member={user} size={20} />}
          value={draft.nickname ?? nickname} change={(nickname) => update({ nickname })} disabled={busy || !writable} />
        {!writable && <small>{room.silenced?.includes(user.id) ? '禁言期间无法修改群昵称' : '只读成员无法修改群昵称'}</small>}
      </div>}
      <section role="radiogroup" aria-label="消息免打扰">
        <h3>消息免打扰</h3>
        <div className="group-delivery">
          {modes.map(([value, label, Icon]) => <label key={value}>
            <Icon size={17} aria-hidden="true" /><span className="grow">{label}</span>
            <input type="radio" name="delivery" checked={mode === value} disabled={busy}
              onChange={() => update({ delivery: setPolicyMode(current, value) })} />
          </label>)}
        </div>
        {mode === 'blocked' && <small className="group-block-warning" role="status">
          屏蔽期间不接收其他成员的新消息，解除后不会补发。
        </small>}
      </section>
      <section role="group" aria-label="群通知设置">
        <h3>{notificationsOnly ? '通知类型' : '群通知设置'}</h3>
        {flags.map(([key, label, Icon]) => <button key={key} type="button" className="contact-option"
          role="switch" aria-checked={notifications[key]} disabled={busy || mode === 'blocked'}
          onClick={() => update({ notifications: { ...notifications, [key]: !notifications[key] } })}>
          <Icon size={17} aria-hidden="true" />
          <span className="grow">{label}</span><span className="contact-toggle" />
        </button>)}
      </section>
      {error && <div className="chat-invite-error" role="alert">{error}</div>}
    </form>
  </Modal>, document.body)
}
