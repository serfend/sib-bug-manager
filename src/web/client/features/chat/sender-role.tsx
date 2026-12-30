import { Crown, ShieldCheck } from 'lucide-react'
import { isAdmin } from '../../../../shared/permissions.mjs'
import type { Member } from '../../core/workspace'
import type { ChatRoom } from './chat-model'

export function SenderRole({ room, member }: { room: ChatRoom; member?: Member }) {
  if (!member || room.kind === 'direct') return null
  const owner = room.owner === member.id
  if (!owner && !isAdmin(member)) return null
  if (!room.members.includes(member.id)) return null
  const Icon = owner ? Crown : ShieldCheck
  return <span className="chat-sender-role" data-role={owner ? 'owner' : 'admin'}>
    <Icon size={12} aria-hidden="true" />{owner ? '群主' : '管理员'}
  </span>
}
