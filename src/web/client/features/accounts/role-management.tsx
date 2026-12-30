import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight, ChevronRight, ClipboardCheck, CodeXml, Eye, FolderKanban, Layers, LockKeyhole,
  PanelsTopLeft, Pencil, Plus, Shield, ShieldCheck, Trash2, UserPlus, UserRoundCog, UsersRound,
} from 'lucide-react'
import { hasWorkspaceAccess, isAdmin, roles } from '../../../../shared/permissions.mjs'
import { useBrowse } from '../../core/journey'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { RoleEditor, type RoleDraft } from './role-editor'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { RoleOverview } from './permission-management'
import { LoginStatus, matchesUser, UserIdentity, type Account } from './user-identity'
import './role-management.css'

const icons = [ShieldCheck, CodeXml, ClipboardCheck, PanelsTopLeft, Eye]
type Accounts = Map<number, Account>

function MemberSearch({ label, query, search }: { label: string; query: string; search: (q: string) => void }) {
  return <SearchInput className="permission-search" aria-label={label} placeholder="搜索姓名、账号或编号"
    value={query} onChange={search} />
}

function AssignMember({ role, accounts, choose, close }: {
  role: string; accounts: Accounts; choose: (member: Member) => void; close: () => void
}) {
  const { directory, roleCatalog } = useApp()
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const candidates = directory.filter((m) => !isAdmin(m) && m.role !== role && matchesUser(m, accounts.get(m.id), term))
  return <Modal title={'分配成员 · ' + roleCatalog.find((r) => r.id === role)?.name} close={close} small>
    <MemberSearch label="搜索可分配成员" query={query} search={search} />
    <div className="permission-people role-candidates">
      {candidates.map((m) => <button key={m.id} onClick={() => choose(m)}>
        <UserIdentity member={m} account={accounts.get(m.id)} size={32} />
        <small className="truncate">{m.roleName ?? m.role}</small><ChevronRight size={15} />
      </button>)}
      {!candidates.length && <div className="empty" role="status">
        {term ? '没有匹配的成员' : '没有可分配的其他成员'}
      </div>}
    </div>
  </Modal>
}

export function RoleManagement({ accounts, view, edit, refresh, loading }: {
  accounts: Accounts; view: (id: number) => void; edit: (member: Member, role?: string) => void
  refresh: () => Promise<void>; loading: boolean
}) {
  const { directory, roleCatalog } = useApp()
  const [selected, setRole] = useBrowse('activeRole', () => directory.find((m) => !isAdmin(m))?.role ?? roles[0])
  const [draft, open] = useState<RoleDraft>()
  const [filter, setFilter] = useState('')
  const [query, search] = useBrowse('roleSearch', '')
  const [assigning, assign] = useState(false)
  const term = query.trim().toLowerCase()
  const groups = useMemo(() => roleCatalog.map((definition) => ({
    definition, index: roles.indexOf(definition.id), members: directory.filter((m) => m.role === definition.id),
  })), [directory, roleCatalog])
  const { definition, members } = groups.find((g) => g.definition.id === selected) ?? groups[0]
  const role = definition.id
  const active = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!filter) active.current?.scrollIntoView({ block: 'nearest' })
  }, [role, filter])
  const visible = groups.filter((g) => g.definition.name.toLowerCase().includes(filter.trim().toLowerCase()))
  const matches = members.filter((m) => matchesUser(m, accounts.get(m.id), term))
  const editable = definition.id !== roles[0]
  function select(next: string) {
    if (role === next) return
    setRole(next)
    search('')
  }
  const add = <button className="btn primary role-create" onClick={() => open({ action: 'create' })}>
    <Plus size={15} />新增角色
  </button>
  return <div className="permission-layout role-layout">
    <div className="permission-sidebar">
      <SearchForm className="permission-tools role-finder compact" label="角色筛选"
        onReset={() => setFilter('')} extra={add}>
        <SearchInput className="permission-search" aria-label="搜索角色" placeholder="搜索角色" value={filter} onChange={setFilter} />
      </SearchForm>
      <div className="role-groups">
        {['内置角色', '自定义角色'].map((label, i) => {
          const items = visible.filter((g) => i === 0 ? g.index >= 0 : g.index < 0)
          return items.length > 0 && <div key={label}>
            <div className="permission-tools"><strong>{label}</strong><small>{items.length}</small></div>
            <div className="role-list" role="group" aria-label={label}>
              {items.map(({ definition: { id, name }, index, members }) => {
                const Icon = icons[index] ?? Shield
                return <button key={id} ref={role === id ? active : undefined} aria-pressed={role === id} onClick={() => select(id)}>
                  <span className="role-symbol" data-icon={index}><Icon size={18} /></span>
                  <span className="truncate" title={name}>{name}</span>
                  <small aria-label={members.length + ' 名成员'}>{members.length}</small>
                </button>
              })}
            </div>
          </div>
        })}
        {!visible.length && <div className="empty" role="status">没有匹配的角色
          <button className="link" onClick={() => setFilter('')}>清空搜索</button>
        </div>}
      </div>
    </div>
    <div className="permission-detail">
      <div className="permission-tools role-select">
        <label htmlFor="active-role">{groups.some((g) => g.index < 0) ? '全部角色' : '内置角色'}</label>
        <select id="active-role" value={role} onChange={(e) => select(e.target.value)}>
          {groups.map(({ definition: { id, name }, members }) => <option key={id} value={id}>
            {name} · {members.length} 人
          </option>)}
        </select>
        {add}
      </div>
      <RoleOverview role={role} actions={<>
        <button className="link" onClick={() => open({ action: 'update', base: definition })}>
          <Pencil size={15} />编辑角色
        </button>
        {editable && <IconButton name="删除角色" className="icon-btn role-delete" icon={Trash2}
          onClick={() => open({ action: 'delete', base: definition })} />}
      </>} />
      <SearchForm className="permission-tools role-actions" label="角色成员筛选" onReset={() => search('')}
        refreshLabel="刷新角色和权限" onRefresh={refresh} loading={loading}
        extra={editable && <button className="btn primary" onClick={() => assign(true)}>
          <UserPlus size={15} />分配成员
        </button>}>
        <h3>角色成员</h3><small aria-live="polite">{term ? matches.length + ' / ' : ''}{members.length}</small>
        <span className="grow" />
        <MemberSearch label="搜索角色成员" query={query} search={search} />
      </SearchForm>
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
    {draft && <RoleEditor draft={draft} close={() => open(undefined)} saved={(id) => {
      open(undefined)
      setFilter('')
      select(draft.action === 'delete' ? roles[0] : id)
    }} />}
    {assigning && editable && <AssignMember accounts={accounts} role={role} close={() => assign(false)}
      choose={(member) => { assign(false); edit(member, role) }} />}
  </div>
}
