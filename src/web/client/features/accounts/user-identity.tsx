import { useApp, type Member } from '../../core/workspace'
import { Avatar } from '../../ui/people'

export type Account = { id: number; login: string; disabled: boolean }

export function matchesUser(member: Member, account: Account | undefined, term: string) {
  return !term || [member.name, account?.login, '#' + member.id].some((s) => s?.toLowerCase().includes(term))
}

export function UserIdentity({ member, account, size = 36 }: { member: Member; account?: Account; size?: number }) {
  const { user } = useApp()
  return <div className="access-row user-identity" data-tone={member.id % 5}>
    <Avatar member={member} size={size} />
    <div className="grow">
      <div><strong className="truncate" title={member.name}>{member.name}</strong>
        {member.id === user.id && <small>我</small>}</div>
      <small className="truncate" title={account?.login}>{account?.login ?? '#' + member.id}</small>
    </div>
  </div>
}

export function LoginStatus({ disabled }: { disabled: boolean }) {
  return <span className={'login-status' + (disabled ? ' disabled' : '')}>{disabled ? '已停用' : '正常'}</span>
}
