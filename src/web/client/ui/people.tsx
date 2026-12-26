import { CircleUserRound } from 'lucide-react'
import { useApp, type Member } from '../core/workspace'

export function Avatar({ member, size = 24 }: { member?: Member; size?: number }) {
  const style = { width: size, height: size }
  return (
    <span className="avatar initials" style={style}>
      {member ? member.name[0] : <CircleUserRound size={size - 2} />}
    </span>
  )
}
export function Person({ id, size = 24 }: { id: number; size?: number }) {
  const { members } = useApp()
  const member = members.find((m) => m.id === id)
  return (
    <span className="person">
      <Avatar member={member} size={size} />
      <span className="truncate">{member?.name ?? (id ? '前成员 #' + id : '未分配')}</span>
    </span>
  )
}
