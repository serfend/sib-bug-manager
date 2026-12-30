import { useState } from 'react'
import { CircleUserRound, UserRound } from 'lucide-react'
import { apiPath } from '../core/api'
import { profilePage } from '../core/navigation'
import { useApp, type Issue, type Member } from '../core/workspace'
import { ownerIds } from '../../../shared/issue-owners.mjs'

export function memberTitle(member: Member) {
  return member.login ? member.name + ' · ' + member.login : member.name
}

export function memberCaption(member: Member, alias?: string) {
  const detail = alias && alias !== member.name ? member.name : member.roleName ?? member.role
  return member.login ? member.login + ' · ' + detail : detail
}

export function Avatar({ member, size = 24, title = member && memberTitle(member) }: { member?: Member; size?: number; title?: string }) {
  const style = { width: size, height: size }
  const [failed, fail] = useState<string>()
  if (member?.avatar && failed !== member.avatar) {
    const version = member.avatar
    return <img className="avatar" style={style} title={title || undefined} alt="" crossOrigin="use-credentials"
      src={apiPath('avatars/' + member.id + '/' + encodeURIComponent(version))} onError={() => fail(version)} />
  }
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
      <span className="truncate" title={member?.login ? name + ' · ' + member.login : name}>
        {name}
      </span>
    </span>
  )
}

export function IssueOwners({ issue, size = 24, source = 'members', full }: {
  issue: Pick<Issue, 'owner' | 'owners'>
  size?: number
  source?: 'members' | 'directory'
  full?: boolean
}) {
  const people = useApp()[source]
  const ids = ownerIds(issue)
  if (!ids.length) return <span className="person owner-empty">
    <span style={{ width: size, height: size }}><UserRound size={Math.round(size * 0.63)} /></span>未分配
  </span>
  if (ids.length === 1) return <Person id={issue.owner} size={size} source={source} />
  if (full) return <span className="owner-list">
    {ids.map((id) => <Person key={id} id={id} size={20} source={source} />)}
  </span>
  const owners = ids.map((id) => people.find((m) => m.id === id))
  const names = owners.map((member, i) => member?.name ?? '前成员 #' + ids[i]).join('、')
  const compactSize = Math.min(size, 22)
  return <span className="person owner-summary" title={names} aria-label={names}>
    <span className="owner-stack" aria-hidden="true">
      {owners.slice(0, 2).map((member, index) =>
        <Avatar key={ids[index]} member={member} size={compactSize} title="" />)}
      {ids.length > 2 && <span className="owner-extra" style={{ minWidth: compactSize, height: compactSize }}>+{ids.length - 2}</span>}
    </span>
    <span className="truncate">{names}</span>
  </span>
}
