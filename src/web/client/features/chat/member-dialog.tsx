import { useState } from 'react'
import { createPortal } from 'react-dom'
import { cardLimit } from '../../../../shared/chat-members.mjs'
import type { ChatRoom, MemberChange } from '../../../../shared/chat-types'
import { useApp, type Member } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { Avatar, memberTitle } from '../../ui/people'

export type MemberEdit = {
  targets: Member[]
  change: MemberChange
  batch?: { selected: number; done: () => void }
}

function describe(change: MemberChange) {
  switch (change.kind) {
    case 'card': return ['设置群名片', '保存', '群名片已更新']
    case 'remove': return ['移出群聊', '确认移出', '已移出群聊', '移出后将无法再查看本群消息和附件。项目权限和私聊不受影响。']
    case 'admin': return change.enabled
      ? ['设为管理员', '确认设置', '已设为管理员', '管理员可以修改普通成员的群名片、禁言和移出普通成员。权限仅在本群生效。']
      : ['取消管理员', '确认取消', '已取消管理员', '取消后将不再拥有本群的成员管理权限。']
    case 'silence': return change.enabled
      ? ['禁言', '确认禁言', '已禁言', '禁言期间仍可查看本群消息，但无法发言或邀请成员。']
      : ['解除禁言', '确认解除', '已解除禁言', '解除后可按原有权限在本群发言。']
  }
}

export function MemberDialog({ room, targets, change, batch, save, close }: MemberEdit & {
  room: ChatRoom
  save: (ids: number[], change: MemberChange) => Promise<void>; close: () => void
}) {
  const member = targets[0]
  const { toast } = useApp()
  const [names, setNames] = useState<Record<number, string>>(change.kind === 'card' ? change.names : {})
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [title, action, success, detail] = describe(change)
  const modified = change.kind === 'card'
    ? targets.filter(m => (names[m.id] ?? '').trim() !== (change.names[m.id] ?? ''))
    : targets
  const unchanged = !modified.length
  function cardInput(m: Member) {
    return <input value={names[m.id] ?? ''} disabled={busy} placeholder={m.name} maxLength={cardLimit}
      aria-label={batch ? m.name + '的群名片' : '群名片'}
      onChange={(e) => { setNames({ ...names, [m.id]: e.target.value }); report('') }}
      onKeyDown={(e) => {
        if (!batch && e.key === 'Enter' && !e.nativeEvent.isComposing) void submit()
      }} />
  }
  async function submit() {
    if (busy || unchanged) return
    wait(true)
    try {
      const ids = modified.map(m => m.id)
      await save(ids, change.kind === 'card'
        ? { kind: 'card', names: Object.fromEntries(ids.map(id => [id, names[id].trim()])) } : change)
      toast(batch ? success + ' · ' + ids.length + ' 人' : success)
      batch?.done()
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  return createPortal(<Modal small title={title} close={() => { if (!busy) close() }} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className={'btn primary' + (change.kind === 'remove' ? ' chat-confirm-remove' : '')}
      aria-busy={busy} disabled={busy || unchanged} onClick={submit}>{action}</button>
  </>}>
    <div className="chat-member-dialog">
      {batch ? <>
        <div className="chat-batch-summary">
          <strong className="truncate">{room.name} · {targets.length} 人</strong>
          {batch.selected > targets.length && <small>另有 {batch.selected - targets.length} 人不适用，已跳过</small>}
        </div>
        <ul className="chat-batch-targets">
          {targets.map(m => <li key={m.id}>
            <Avatar member={m} size={28} title="" />
            {change.kind === 'card' ? <>
              <div className="chat-batch-member">
                <strong className="truncate" title={m.name}>{m.name}</strong>
                {m.login && <small className="truncate" title={m.login}>{m.login}</small>}
              </div>
              <label className="field grow">{cardInput(m)}</label>
            </> : <>
              <strong className="truncate">{room.cards?.[m.id] || m.name}</strong>
              {room.cards?.[m.id] && <small className="truncate">{m.name}</small>}
              {m.login && <small className="truncate" title={m.login}>{m.login}</small>}
            </>}
          </li>)}
        </ul>
      </> : <div className="chat-member-identity">
        <Avatar member={member} size={38} />
        <div className="grow">
          <strong className="truncate" title={memberTitle(member)}>{member.name}</strong>
          {member.login && <small className="chat-member-login">{member.login}</small>}
          <small className="truncate">{room.name}</small>
        </div>
      </div>}
      {change.kind === 'card' ? <div className="field">
        {!batch && <>群名片{cardInput(member)}</>}
        <small>仅在本群显示，留空恢复原姓名。</small>
      </div> : <div>{detail}</div>}
      {error && <div className="chat-invite-error" role="alert">{error}</div>}
    </div>
  </Modal>, document.body)
}
