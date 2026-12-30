import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import {
  Ban, ChevronLeft, ChevronRight, CircleCheck, FolderKanban, Layers, Mail, MailX,
  RotateCw, Search, ShieldCheck, UserPlus, UserRoundCog, UsersRound,
} from 'lucide-react'
import { hasAccess, hasWorkspaceAccess, isAdmin, roles } from '../../../../shared/permissions.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { useBrowse } from '../../core/journey'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { userManagement } from '../../core/navigation'
import { useApp, type Issue, type Member } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { AssignmentLinks, InviteDialog, recipient, useMemberAccess, type Invite } from './members'
import { PermissionManagement, type PermissionSelection } from './permission-management'
import { Level } from './role-picker'
import { request } from './session'
import { LoginStatus, matchesUser, UserIdentity, type Account } from './user-identity'

type Confirmation = { member: Member; account: Account } | { invite: Invite; scope: string }
const defaults = { query: '', role: '', scope: '', status: '', page: 1 }
const pageSize = 20
const tabs = [
  { id: 'users', label: '全部用户', icon: UsersRound },
  { id: 'permissions', label: '权限管理', icon: ShieldCheck },
  { id: 'invites', label: '待接受邀请', icon: Mail },
] as const
type Tab = typeof tabs[number]['id']

// Logins and account status are private to this screen, never part of workspace sync.
function useAdminList<T>(path: string, revision: number) {
  const { directory } = useApp()
  const [items, setItems] = useState<T[]>()
  const [loading, setLoading] = useState(true)
  const [error, report] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    report('')
    request(path, undefined, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
      .then((data) => { if (!signal.aborted) setItems(data) })
      .catch(() => { if (!signal.aborted) report('加载失败，请刷新重试') })
      .finally(() => { if (!signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [path, directory, revision])
  return { items, loading, error }
}

function UserDetails({ member, account, issues, close, edit, permissions }: {
  member: Member; account?: Account; issues: Issue[]; close: () => void; edit: () => void; permissions: () => void
}) {
  const { projects } = useApp()
  const visible = projects.filter((p) => hasAccess(member, p.id))
  return <Modal title="用户详情" small close={close} footer={<>
    <button className="btn" onClick={permissions}><ShieldCheck size={16} />查看权限</button>
    {!isAdmin(member) && <button className="btn primary" onClick={edit}><UserRoundCog size={16} />编辑权限</button>}
  </>}>
    <UserIdentity member={member} account={account} />
    <div className="user-meta">{member.role}<Level role={member.role} />
      <span className="grow" />{account && <LoginStatus disabled={account.disabled} />}</div>
    <h3>{hasWorkspaceAccess(member) ? '整个工作区' : '已授权项目'} · {visible.length}</h3>
    <div className="user-projects">{visible.map((p) => <span key={p.id}>{p.name}</span>)}
      {!visible.length && '未分配项目'}</div>
    <h3>负责的未关闭缺陷 · {issues.length}</h3>
    {issues.length ? <AssignmentLinks issues={issues} /> : <small>暂无未关闭缺陷</small>}
  </Modal>
}

function ConfirmAction({ action, count, close, reload }: {
  action: Confirmation; count: number; close: () => void; reload: () => void
}) {
  const { user, toast } = useApp()
  const [busy, run] = useSubmission()
  const [error, report] = useState('')
  usePageGuard(busy ? { busy } : undefined)
  const enabling = 'account' in action && action.account.disabled
  const label = 'invite' in action ? '撤销邀请' : enabling ? '启用账号' : '停用账号'
  function submit() {
    void run(async () => {
      report('')
      try {
        if ('invite' in action) {
          await request('admin/revoke', { actor: user.id, id: action.invite.id })
          toast('邀请已撤销')
        } else {
          await request('admin/user-status', { actor: user.id, id: action.member.id, disabled: !enabling })
          toast(action.member.name + ' 的账号已' + (enabling ? '启用' : '停用'))
        }
        close()
      } catch (e) {
        report((e as Error).message)
      } finally {
        reload()
      }
    })
  }
  return <Modal title={label} small close={() => { if (!busy) close() }} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className={'btn ' + (enabling ? 'primary' : 'user-danger')} disabled={busy || !!error}
      onClick={submit}>确认{label.slice(0, 2)}</button>
  </>}>
    {'invite' in action ? <>
      {action.invite.preset && <strong className="invite-recipient">{recipient(action.invite.preset)}</strong>}
      <p>撤销「{action.scope}」的{action.invite.role}邀请（#{action.invite.id}）后，原链接将立即失效{action.invite.preset && '，预留资料将释放'}。</p>
    </> : <>
      <UserIdentity member={action.member} account={action.account} />
      <p>{enabling ? '启用后，该用户可重新登录，按当前角色和授权范围访问工作区。' :
        '该用户将在所有设备上退出，无法再次登录。角色、项目权限和历史记录会保留。'}</p>
      {!enabling && count > 0 && <p className="warning">该用户仍负责 {count} 条未关闭缺陷，停用不会自动转交。</p>}
    </>}
    {error && <p role="alert" className="warning">{error}</p>}
  </Modal>
}

export default function UserManagement({ rows, refresh }: { rows: Issue[]; refresh: () => Promise<void> }) {
  const { directory, projects } = useApp()
  const [tab, setTab] = useBrowse<Tab>('userTab', 'users')
  const [selection, selectMember] = useBrowse<PermissionSelection>('permissionMember', { query: '', role: '' })
  const userFilters = useBrowse('userFilters', defaults)
  const inviteFilters = useBrowse('inviteFilters', defaults)
  const invites = tab === 'invites'
  const [filters, setFilters] = invites ? inviteFilters : userFilters
  const [revision, update] = useState(0)
  const [inviting, invite] = useState(false)
  const [confirmation, confirm] = useState<Confirmation>()
  const [detail, inspect] = useState<number>()
  const { begin, editor } = useMemberAccess(rows, refresh)
  const users = useAdminList<Account>('admin/users', revision)
  const pending = useAdminList<Invite>('admin/invites', revision)
  const accounts = useMemo(() => new Map(users.items?.map((a) => [a.id, a])), [users.items])
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects])
  const assignments = useMemo(() => {
    const byOwner = new Map<number, Issue[]>()
    for (const issue of rows) {
      if (!issue.owner || issue.state === 3) continue
      if (!byOwner.has(issue.owner)) byOwner.set(issue.owner, [])
      byOwner.get(issue.owner)!.push(issue)
    }
    return byOwner
  }, [rows])
  function reload() {
    update((n) => n + 1)
  }
  useEffect(() => {
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [])
  const { query, role, scope, status } = filters
  const term = query.trim().toLowerCase()
  const projectName = (id: number | null) => id === null ? '整个工作区' : names.get(id) ?? '项目 #' + id
  const active = pending.items?.filter((i) => i.expires > Date.now())
  const matches = tab !== 'users' ? [] : directory.filter((m) => {
    const account = accounts.get(m.id)
    if (!matchesUser(m, account, term)) return false
    if (role && m.role !== role) return false
    if (status && account?.disabled !== (status === 'disabled')) return false
    if (scope === 'workspace') return hasWorkspaceAccess(m)
    if (scope === 'none') return !hasWorkspaceAccess(m) && !m.projects?.length
    return !scope || hasAccess(m, Number(scope))
  })
  const invitations = active?.filter((i) => (!role || role === i.role) &&
    (!scope || (scope === 'workspace' ? i.project === null : i.project === Number(scope))) &&
    (!term || [projectName(i.project), recipient(i.preset), '#' + i.id].some((s) => s.toLowerCase().includes(term)))) ?? []
  const count = invites ? invitations.length : matches.length
  const pages = Math.max(1, Math.ceil(count / pageSize))
  const page = Math.min(filters.page, pages)
  const start = (page - 1) * pageSize
  const selected = directory.find((m) => m.id === detail)
  const loading = users.loading || pending.loading
  const current = invites ? pending : users
  const filtered = !!(query || scope || role || status)
  function filter(values: Partial<typeof defaults>) {
    setFilters({ ...filters, page: 1, ...values })
  }
  function switchTab(next: Tab) {
    if (next === tab) return
    setTab(next)
    if (next === 'invites') reload()
  }
  function navigateTabs(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 :
      e.key === 'ArrowRight' ? (index + 1) % tabs.length :
      e.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : undefined
    if (next === undefined) return
    e.preventDefault()
    switchTab(tabs[next].id)
    document.getElementById('tab-' + tabs[next].id)?.focus()
  }
  return <section className="user-management">
    <div className="heading">
      <h1>{userManagement}</h1><div className="grow" />
      <IconButton name="刷新用户和邀请" icon={RotateCw} disabled={loading}
        onClick={() => { reload(); void refresh() }} />
      <button className="btn primary" onClick={() => invite(true)}><UserPlus size={16} />邀请用户</button>
    </div>
    <SelectionGroup className="tabs user-tabs" role="tablist" aria-label={userManagement}>
      {tabs.map(({ id, label, icon: Icon }, index) => <button key={id} id={'tab-' + id} role="tab"
        aria-selected={tab === id} aria-controls={'panel-' + id} tabIndex={tab === id ? 0 : -1}
        className={tab === id ? 'active' : ''} onClick={() => switchTab(id)} onKeyDown={(e) => navigateTabs(e, index)}>
        <Icon size={16} />{label}
        {id !== 'permissions' && <small>{id === 'users' ? directory.length : active?.length ?? '·'}</small>}
      </button>)}
    </SelectionGroup>
    <div role="tabpanel" id={'panel-' + tab} aria-labelledby={'tab-' + tab}>
    {tab === 'permissions' ? <>
      {users.error && <div className="user-error" role="alert">登录信息{users.error}</div>}
      <PermissionManagement accounts={accounts} selection={selection} select={selectMember} edit={begin} />
    </> : <>
    <div className="user-filters">
      <label><Search size={16} /><input type="search" aria-label={invites ? '搜索邀请' : '搜索用户'}
        placeholder={invites ? '搜索姓名、账号、项目或邀请编号' : '搜索姓名、登录账号或编号'}
        value={query} onChange={(e) => filter({ query: e.target.value })} /></label>
      <select aria-label="筛选角色" value={role} onChange={(e) => filter({ role: e.target.value })}>
        <option value="">全部角色</option>
        {roles.slice(invites ? 1 : 0).map((r) => <option key={r}>{r}</option>)}
      </select>
      <select aria-label="筛选授权范围" value={scope} onChange={(e) => filter({ scope: e.target.value })}>
        <option value="">全部范围</option><option value="workspace">整个工作区</option>
        {!invites && <option value="none">未分配项目</option>}
        <optgroup label={invites ? '项目邀请' : '可访问项目'}>
          {projectTree(projects).map(({ project: p }) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </optgroup>
      </select>
      {!invites && <select aria-label="筛选账号状态" value={status} onChange={(e) => filter({ status: e.target.value })}>
        <option value="">全部状态</option><option value="enabled">正常</option><option value="disabled">已停用</option>
      </select>}
      {filtered && <button className="link" onClick={() => setFilters(defaults)}>重置</button>}
    </div>
    {current.error && <div className="user-error" role="alert">{invites ? '邀请列表' : '登录信息'}{current.error}</div>}
    {invites ? <div role="table" aria-label="待接受邀请" className="user-table pending-list">
      <div role="row" className="user-headers">
        {['受邀用户 / 编号', '成员角色', '授权范围', '到期时间', '操作'].map((s) => <span key={s} role="columnheader">{s}</span>)}
      </div>
      {invitations.slice(start, start + pageSize).map((i) => <div role="row" key={i.id}>
        <div role="cell" className="invite-no">
          <Mail size={16} />
          <div className="grow">
            <div><strong className="truncate" title={i.preset?.name}>
              {i.preset?.name ?? (i.preset ? '姓名待填写' : '未指定用户')}
            </strong><small>#{i.id}</small></div>
            {i.preset?.login && <small className="truncate" title={i.preset.login}>{i.preset.login}</small>}
          </div>
        </div>
        <div role="cell" className="user-role">{i.role}<Level role={i.role} /></div>
        <div role="cell" className="user-scope">{i.project === null ? <Layers size={15} /> : <FolderKanban size={15} />}
          <span className="truncate" title={projectName(i.project)}>{projectName(i.project)}</span></div>
        <div role="cell" className="user-expiry">{new Date(i.expires).toLocaleString('zh-CN', { hour12: false })}</div>
        <div role="cell" className="user-actions">
          <button className="link" onClick={() => confirm({ invite: i, scope: projectName(i.project) })}>
            <MailX size={15} />撤销</button>
        </div>
      </div>)}
    </div> : <div role="table" aria-label="工作区用户" className="user-table">
      <div role="row" className="user-headers">
        {['用户 / 登录账号', '工作区角色', '授权范围', '未关闭缺陷', '账号状态', '操作'].map((s) =>
          <span key={s} role="columnheader">{s}</span>)}
      </div>
      {matches.slice(start, start + pageSize).map((m) => {
        const account = accounts.get(m.id)
        const all = hasWorkspaceAccess(m)
        const granted = m.projects?.map(projectName) ?? []
        const open = assignments.get(m.id)?.length ?? 0
        return <div role="row" key={m.id}>
          <div role="cell" className="user-info">
            <button onClick={() => inspect(m.id)} aria-label={'查看用户 ' + m.name}>
              <UserIdentity member={m} account={account} />
            </button>
          </div>
          <div role="cell" className="user-role">{m.role}<Level role={m.role} /></div>
          <div role="cell" className="user-scope">
            {all ? <><Layers size={15} />整个工作区</> : !granted.length ? <small>未分配项目</small> :
              <button title={granted.join('、')} onClick={() => inspect(m.id)}>
                <FolderKanban size={15} /><span className="truncate">{granted[0]}</span>
                {granted.length > 1 && <small>+{granted.length - 1}</small>}
              </button>}
          </div>
          <div role="cell" className="user-count">
            {open ? <button className="link" aria-label={m.name + ' 负责的未关闭缺陷 ' + open}
              onClick={() => inspect(m.id)}>{open}</button> : '0'}
          </div>
          <div role="cell" className="user-status">{account ? <LoginStatus disabled={account.disabled} /> : '·'}</div>
          <div role="cell" className="user-actions">
            {isAdmin(m) ? <span title="管理员权限不可更改"><ShieldCheck size={16} />管理员</span> : <>
              <IconButton icon={UserRoundCog} name={'管理 ' + m.name + ' 的权限'} onClick={() => begin(m)} />
              <IconButton icon={account?.disabled ? CircleCheck : Ban} disabled={!account || !!users.error}
                name={(account?.disabled ? '启用账号 ' : '停用账号 ') + m.name}
                onClick={() => account && confirm({ member: m, account })} />
            </>}
          </div>
        </div>
      })}
    </div>}
    {!count && <div className="empty" role="status">
      {current.loading ? '加载中…' : current.error ? '暂时无法获取数据' :
        filtered ? '没有符合条件的结果' : '暂无待接受邀请'}
      {filtered && <button className="link" onClick={() => setFilters(defaults)}>清空筛选</button>}
    </div>}
    {count > 0 && <div className="user-pagination">
      <span aria-live="polite">共 {count} {invites ? '条邀请' : '名用户'}</span>
      {pages > 1 && <>
        <IconButton icon={ChevronLeft} name="上一页" disabled={page === 1} onClick={() => filter({ page: page - 1 })} />
        {page} / {pages}
        <IconButton icon={ChevronRight} name="下一页" disabled={page === pages} onClick={() => filter({ page: page + 1 })} />
      </>}
    </div>}
    </>}
    </div>
    {inviting && <InviteDialog chooseProject close={() => { invite(false); reload() }} />}
    {selected && <UserDetails member={selected} account={accounts.get(selected.id)}
      issues={assignments.get(selected.id) ?? []} close={() => inspect(undefined)}
      permissions={() => {
        inspect(undefined)
        selectMember({ id: selected.id, role: '', query: '' })
        switchTab('permissions')
        document.getElementById('tab-permissions')?.focus()
      }}
      edit={() => { inspect(undefined); begin(selected) }} />}
    {confirmation && <ConfirmAction action={confirmation} close={() => confirm(undefined)} reload={reload}
      count={'member' in confirmation ? assignments.get(confirmation.member.id)?.length ?? 0 : 0} />}
    {editor}
  </section>
}
