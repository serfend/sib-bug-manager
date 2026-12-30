import { useEffect, useMemo, useState } from 'react'
import { ContactRound, Mail, ShieldCheck, UserPlus, UsersRound } from 'lucide-react'
import { useBrowse } from '../../core/journey'
import { permissionManagement, userManagement } from '../../core/navigation'
import { useApp, type Issue } from '../../core/workspace'
import { SelectionGroup } from '../../ui/controls'
import { InviteDialog, useMemberAccess, type Invite } from './members'
import { PermissionManagement, type PermissionSelection } from './permission-management'
import { RoleManagement } from './role-management'
import { useAdminList } from './use-admin-list'
import type { Account } from './user-identity'
import UserManagement from './user-management'

const userTabs = [
  { id: 'users', label: '全部用户', icon: UsersRound },
  { id: 'invites', label: '待接受邀请', icon: Mail },
] as const
const accessTabs = [
  { id: 'roles', label: '角色管理', icon: ContactRound },
  { id: 'permissions', label: permissionManagement, icon: ShieldCheck },
] as const
type Tab = (typeof userTabs | typeof accessTabs)[number]['id']

export default function AccountManagement({ users, rows, refresh, visitProject, visitPermissions }: {
  users: boolean; rows: Issue[]; refresh: () => Promise<void>
  visitProject: (id: number) => void; visitPermissions: (id: number) => void
}) {
  const { directory } = useApp()
  const title = users ? userManagement : permissionManagement
  const tabs = users ? userTabs : accessTabs
  const [selection, selectMember] = useBrowse<PermissionSelection>('permissionMember', { query: '', role: '' })
  const [tab, setTab] = useBrowse<Tab>('accountTab', selection.id ? 'permissions' : tabs[0].id)
  const [revision, update] = useState(0)
  const [inviting, invite] = useState(false)
  const { begin, beginRole, editor } = useMemberAccess(rows, refresh)
  const logins = useAdminList<Account>('admin/users', revision)
  const pending = useAdminList<Invite>(users ? 'admin/invites' : undefined, revision)
  const accounts = useMemo(() => new Map(logins.items?.map((a) => [a.id, a])), [logins.items])
  const active = pending.items?.filter((i) => i.expires > Date.now())
  const current = tab === 'invites' ? pending : logins
  function reload() {
    update((n) => n + 1)
  }
  function refreshAccounts() {
    reload()
    return refresh()
  }
  useEffect(() => {
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [])
  function switchTab(next: Tab) {
    if (next === tab) return
    setTab(next)
    if (next === 'invites') reload()
  }
  return <section className="user-management">
    <div className="heading">
      <h1>{title}</h1><div className="grow" />
      {users && <button className="btn primary" onClick={() => invite(true)}><UserPlus size={16} />邀请用户</button>}
    </div>
    <SelectionGroup className="tabs user-tabs" role="tablist" aria-label={title}>
      {tabs.map(({ id, label, icon: Icon }) => <button key={id} id={'tab-' + id} role="tab"
        aria-selected={tab === id} aria-controls="account-panel" tabIndex={tab === id ? 0 : -1}
        className={tab === id ? 'active' : ''} onClick={() => switchTab(id)}>
        <Icon size={16} />{label}
        {users && <small>{id === 'users' ? directory.length : active?.length ?? '·'}</small>}
      </button>)}
    </SelectionGroup>
    <div role="tabpanel" id="account-panel" aria-labelledby={'tab-' + tab}>
      {current.error && <div className="user-error" role="alert">
        {tab === 'invites' ? '邀请列表' : '登录信息'}{current.error}
      </div>}
      {users ? <UserManagement rows={rows} accounts={accounts} invites={tab === 'invites'} active={active}
        loading={current.loading} error={current.error} reload={reload} refresh={refreshAccounts} begin={begin}
        visitProject={visitProject} visitPermissions={visitPermissions} /> :
        tab === 'roles' ? <RoleManagement accounts={accounts} refresh={refreshAccounts} loading={logins.loading} edit={beginRole} view={(id) => {
          selectMember({ id, query: '', role: '' })
          switchTab('permissions')
          document.getElementById('tab-permissions')?.focus()
        }} /> :
        <PermissionManagement accounts={accounts} refresh={refreshAccounts} loading={logins.loading}
          selection={selection} select={selectMember} edit={begin} />}
    </div>
    {inviting && <InviteDialog chooseProject close={() => { invite(false); reload() }} />}
    {editor}
  </section>
}
