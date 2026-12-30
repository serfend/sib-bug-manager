import { CircleUserRound } from 'lucide-react'
import { profilePage } from '../core/navigation'
import { useApp, type Member } from '../core/workspace'

export function Avatar({ member, size = 24, title = member?.name }: { member?: Member; size?: number; title?: string }) {
  const style = { width: size, height: size }
  return (
    <span className="avatar initials" style={style} data-tone={member && member.id % 5} title={title || undefined}>
      {member ? Array.from(member.name)[0] : <CircleUserRound size={size - 2} />}
    </span>
  )
}

// Standalone avatars can navigate. Avatars inside pickers and other buttons stay presentational.
export function MemberAvatar({ member, size }: { member?: Member; size: number }) {
  const { user, go } = useApp()
  if (member?.id !== user.id) return <Avatar member={member} size={size} />
  return <button type="button" className="self-avatar" title={profilePage} aria-label={'查看我的' + profilePage}
    onClick={(event) => { event.stopPropagation(); go(profilePage) }}>
    <Avatar member={member} size={size} title="" />
  </button>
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
  return <PersonLabel member={member} name={name} size={size} />
}

export function PersonLabel({ member, name, size = 24 }: { member?: Member; name: string; size?: number }) {
  return (
    <span className="person">
      <Avatar member={member} size={size} />
      <span className="truncate" title={name}>
        {name}
      </span>
    </span>
  )
}
