import { useMemo, useState } from 'react'
import {
  ArrowUpRight, ChevronRight, ClipboardCheck, CodeXml, Eye, FolderKanban, Layers, LockKeyhole,
  PanelsTopLeft, Search, ShieldCheck, UserPlus, UserRoundCog, UsersRound,
} from 'lucide-react'
import { assignableRoles, hasWorkspaceAccess, isAdmin, roles } from '../../../../shared/permissions.mjs'
import { useBrowse } from '../../core/journey'
import { useApp, type Member } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { RoleOverview } from './permission-management'
import { LoginStatus, matchesUser, UserIdentity, type Account } from './user-identity'
import './role-management.css'

const icons = [ShieldCheck, CodeXml, ClipboardCheck, PanelsTopLeft, Eye]
type Accounts = Map<number, Account>

function MemberSearch({ label, query, search }: { label: string; query: string; search: (q: string) => void }) {
  return <label className="permission-search"><Search size={15} />
    <input type="search" aria-label={label} placeholder="搜索姓名、账号或编号"
      value={query} onChange={(e) => search(e.target.value)} />
  </label>
}

function AssignMember({ role, accounts, choose, close }: {
  role: string; accounts: Accounts; choose: (member: Member) => void; close: () => void
}) {
  const { directory } = useApp()
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const candidates = directory.filter((m) => !isAdmin(m) && m.role !== role && matchesUser(m, accounts.get(m.id), term))
  return <Modal title={'分配成员 · ' + role} close={close} small>
    <MemberSearch label="搜索可分配成员" query={query} search={search} />
    <div className="permission-people role-candidates">
      {candidates.map((m) => <button key={m.id} onClick={() => choose(m)}>
        <UserIdentity member={m} account={accounts.get(m.id)} size={32} />
        <small>{m.role}</small><ChevronRight size={15} />
      </button>)}
      {!candidates.length && <div className="empty" role="status">
        {term ? '没有匹配的成员' : '没有可分配的其他成员'}
      </div>}
    </div>
  </Modal>
}

export function RoleManagement({ accounts, view, edit }: {
  accounts: Accounts; view: (id: number) => void; edit: (member: Member, role?: string) => void
}) {
  const { directory } = useApp()
  const [role, setRole] = useBrowse('activeRole', () => directory.find((m) => !isAdmin(m))?.role ?? roles[0])
  const [query, search] = useBrowse('roleSearch', '')
  const [assigning, assign] = useState(false)
  const term = query.trim().toLowerCase()
  const groups = useMemo(() => roles.map((name, index) => ({
    name, Icon: icons[index], members: directory.filter((m) => m.role === name),
  })), [directory])
  const members = groups.find((group) => group.name === role)!.members
  const matches = members.filter((m) => matchesUser(m, accounts.get(m.id), term))
  const editable = assignableRoles.includes(role)
  function select(next: string) {
    if (role === next) return
    setRole(next)
    search('')
  }
  return <div className="permission-layout role-layout">
    <div className="permission-sidebar">
      <div className="permission-tools"><strong>内置角色</strong><small>{roles.length}</small></div>
      <div className="role-list" role="group" aria-label="内置角色">
        {groups.map(({ name, Icon, members }) =>
          <button key={name} aria-pressed={role === name} onClick={() => select(name)}>
            <span className="role-symbol"><Icon size={18} /></span>
            {name}<small aria-label={members.length + ' 名成员'}>{members.length}</small>
          </button>
        )}
      </div>
    </div>
    <div className="permission-detail">
      <div className="permission-tools role-select">
        <label htmlFor="active-role">内置角色</label>
        <select id="active-role" value={role} onChange={(e) => select(e.target.value)}>
          {groups.map(({ name, members }) => <option key={name} value={name}>
            {name} · {members.length} 人
          </option>)}
        </select>
      </div>
      <RoleOverview role={role} standalone />
      <div className="permission-tools role-actions">
        <h3>角色成员</h3><small aria-live="polite">{term ? matches.length + ' / ' : ''}{members.length}</small>
        <span className="grow" />
        <MemberSearch label="搜索角色成员" query={query} search={search} />
        {editable && <button className="btn primary" onClick={() => assign(true)}>
          <UserPlus size={15} />分配成员
        </button>}
      </div>
      <div role="table" aria-label="角色成员" className="role-members">
        <div role="row" className="role-columns">
          {['成员 / 登录账号', '授权范围', '账号状态', '操作'].map((s) => <span role="columnheader" key={s}>{s}</span>)}
        </div>
        {matches.map((member) => {
          const account = accounts.get(member.id)
          return <div role="row" key={member.id}>
            <div role="cell"><UserIdentity member={member} account={account} size={34} /></div>
            <div role="cell" className="user-scope">
              {hasWorkspaceAccess(member) ? <><Layers size={15} />整个工作区</> :
                member.projects?.length ? <><FolderKanban size={15} />{member.projects.length} 个项目</> :
                  <small>未分配项目</small>}
            </div>
            <div role="cell">{account ? <LoginStatus disabled={account.disabled} /> : '·'}</div>
            <div role="cell">
              {editable ? <button className="link" onClick={() => edit(member)}>
                <UserRoundCog size={15} />调整角色
              </button> : <LockKeyhole size={15} aria-label="管理员权限固定" />}
              <button className="link" onClick={() => view(member.id)}>查看权限<ArrowUpRight size={15} /></button>
            </div>
          </div>
        })}
      </div>
      {!matches.length && <div className="empty" role="status">
        <UsersRound />{term ? '没有匹配的成员' : '该角色暂无成员'}
        {term && <button className="link" onClick={() => search('')}>清空筛选</button>}
      </div>}
    </div>
    {assigning && <AssignMember accounts={accounts} role={role} close={() => assign(false)}
      choose={(member) => { assign(false); edit(member, role) }} />}
  </div>
}
