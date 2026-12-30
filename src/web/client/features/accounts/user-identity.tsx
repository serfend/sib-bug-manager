import { useApp, type Member } from '../../core/workspace'
import { Avatar, MemberAvatar } from '../../ui/people'

export type Account = { id: number; login: string; disabled: boolean }

export function matchesUser(member: Member, account: Account | undefined, term: string) {
  return !term || [member.name, account?.login ?? member.login, '#' + member.id].some((s) => s?.toLowerCase().includes(term))
}

export function UserIdentity({ member, account, size = 36, inspect, picker }: {
  member: Member; account?: Account; size?: number; inspect?: () => void; picker?: boolean
}) {
  const { user } = useApp()
  const self = member.id === user.id && !picker
  const login = account?.login ?? member.login
  const identity = <>
    {!self && <Avatar member={member} size={size} />}
    <div className="grow">
      <div><strong className="truncate" title={member.name}>{member.name}</strong>
        {member.id === user.id && <small>我</small>}</div>
      {login && <small className="truncate" title={login}>{login}</small>}
    </div>
  </>
  return <div className="access-row user-identity" data-tone={member.id % 5}>
    {self && <MemberAvatar member={member} size={size} />}
    {inspect ? <button className="grow" onClick={inspect} aria-label={'查看用户 ' + member.name}>
      {identity}
    </button> : identity}
  </div>
}

export function LoginStatus({ disabled }: { disabled: boolean }) {
  return <span className={'login-status' + (disabled ? ' disabled' : '')}>{disabled ? '已停用' : '正常'}</span>
}
