import { CircleUserRound } from 'lucide-react'
import { useApp, type Member } from '../core/workspace'

export function Avatar({ member, size = 24 }: { member?: Member; size?: number }) {
  const style = { width: size, height: size }
  return (
    <span className="avatar initials" style={style} data-tone={member && member.id % 5} title={member?.name}>
      {member ? member.name[0] : <CircleUserRound size={size - 2} />}
    </span>
  )
}
export function Person({
  id,
  size = 24,
  source = 'members',
}: {
  id: number
  size?: number
  source?: 'members' | 'directory'
}) {
  const member = useApp()[source].find((m) => m.id === id)
  const name = member?.name ?? (id ? '前成员 #' + id : '未分配')
  return (
    <span className="person">
      <Avatar member={member} size={size} />
      <span className="truncate" title={name}>
        {name}
      </span>
    </span>
  )
}
