import { createContext, useContext, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Clock3, EyeOff, Minus } from 'lucide-react'
import { presenceModes } from '../../../../shared/chat-presence.mjs'
import type { PresenceMode } from '../../../../shared/chat-types'
import { useApp, type Member } from '../../core/workspace'
import { MenuItem, Popup } from '../../ui/controls'
import { Avatar, memberTitle } from '../../ui/people'
import type { ChatState } from './use-chat'
import './presence.css'

type Status = PresenceMode | 'offline'
const labels = { online: '在线', busy: '忙碌', away: '离开', invisible: '隐身', offline: '离线' }
export const PresenceContext = createContext<Pick<ChatState, 'presence' | 'setPresence'> | null>(null)

function useStatus(id?: number): Status {
  const { user } = useApp()
  const presence = useContext(PresenceContext)?.presence
  if (id === user.id && presence) return presence.members[id] ?? presence.mode
  return (id && presence?.members[id]) || 'offline'
}

function Indicator({ status }: { status: Status }) {
  return <span className="presence-indicator" data-presence={status} aria-hidden="true">
    {status === 'online' && <Check size={10} strokeWidth={3.5} />}
    {status === 'busy' && <Minus size={10} strokeWidth={4} />}
    {status === 'away' && <Clock3 size={13} strokeWidth={2.7} />}
    {status === 'invisible' && <EyeOff size={14} strokeWidth={2.5} />}
  </span>
}

export function PresenceAvatar({ member, size, title = '' }: { member?: Member; size: number; title?: string }) {
  const status = useStatus(member?.id)
  return <span className="presence-avatar" title={member ? memberTitle(member) + ' · ' + labels[status] : undefined}>
    <Avatar member={member} size={size} title={title} />
    {member && <span className="presence-badge" role="img" aria-label={labels[status]} title={labels[status]}>
      <Indicator status={status} />
    </span>}
  </span>
}

export function PresenceLabel({ id, compact }: { id: number; compact?: boolean }) {
  const status = useStatus(id)
  return <><span className="presence-text" data-presence={status}>{labels[status]}</span>{!compact && ' · '}</>
}

export function OnlineCount({ ids }: { ids: number[] }) {
  const presence = useContext(PresenceContext)?.presence
  if (!presence) return null
  const online = ids.filter(id => presence.members[id] === 'online' || presence.members[id] === 'busy')
  return <> · {online.length} 人在线</>
}

export function PresencePicker({ accountMenu }: { accountMenu?: () => void }) {
  const { user, toast } = useApp()
  const { presence, setPresence } = useContext(PresenceContext)!
  const [busy, wait] = useState(false)
  const status = useStatus(user.id)
  async function choose(mode: PresenceMode) {
    wait(true)
    try {
      await setPresence(mode)
    } catch (reason) {
      toast((reason as Error).message)
    } finally {
      wait(false)
    }
  }
  return <Popup className={accountMenu ? 'menu-item presence-account' : 'presence-trigger'}
    name={accountMenu ? '在线状态' : '设置在线状态'} wide={196} disabled={busy || !presence}
    tip={'我的状态：' + labels[status]} trigger={<>
      <Indicator status={status} />
      {accountMenu && <span className="grow">在线状态</span>}
      <span className="presence-text" data-presence={status}>{labels[status]}</span>
      {accountMenu ? <ChevronRight size={14} /> : <ChevronDown size={13} />}
    </>}>
    {close => <div className="presence-menu">
      <div className="presence-owner">
        <Avatar member={user} size={32} />
        <span className="grow"><strong className="truncate">{user.name}</strong>
          <small className="truncate" title={user.login}>{user.login || '我的在线状态'}</small></span>
      </div>
      {presenceModes.map(mode => <MenuItem key={mode} selected={presence?.mode === mode}
        onClick={() => { close(); accountMenu?.(); void choose(mode) }}>
        <Indicator status={mode} />
        <span>{labels[mode]}</span>
        {mode === 'invisible' && <small aria-hidden="true">对外显示离线</small>}
      </MenuItem>)}
    </div>}
  </Popup>
}
