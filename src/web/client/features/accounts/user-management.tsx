import { useMemo, useState } from 'react'
import {
  Ban, ChevronLeft, ChevronRight, CircleCheck, FolderKanban, Layers, Mail, MailX,
  ShieldCheck, UserRoundCog,
} from 'lucide-react'
import { hasAccess, hasWorkspaceAccess, isAdmin, roles } from '../../../../shared/permissions.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { useBrowse } from '../../core/journey'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp, type Issue, type Member } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { recipient, type Invite } from './members'
import { request } from './session'
import { UserDetails, type DetailTab } from './user-details'
import { LoginStatus, matchesUser, UserIdentity, type Account } from './user-identity'

type Confirmation = { member: Member; account: Account } | { invite: Invite; scope: string }
const defaults = { query: '', role: '', scope: '', status: '', page: 1 }
const pageSize = 20

function ConfirmAction({ action, count, close, reload }: {
  action: Confirmation; count: number; close: () => void; reload: () => void
}) {
  const { user, toast, roleCatalog } = useApp()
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
      <p>撤销「{action.scope}」的{roleCatalog.find((r) => r.id === action.invite.role)?.name}邀请（#{action.invite.id}）后，原链接将立即失效{action.invite.preset && '，预留资料将释放'}。</p>
    </> : <>
      <UserIdentity member={action.member} account={action.account} />
      <p>{enabling ? '启用后，该用户可重新登录，按当前角色和授权范围访问工作区。' :
        '该用户将在所有设备上退出，无法再次登录。角色、项目权限和历史记录会保留。'}</p>
      {!enabling && count > 0 && <p className="warning">该用户仍负责 {count} 条未关闭缺陷，停用不会自动转交。</p>}
    </>}
    {error && <p role="alert" className="warning">{error}</p>}
  </Modal>
}

export default function UserManagement({ rows, accounts, active, invites, loading, error, reload, refresh,
  begin, visitProject, visitPermissions }: {
  rows: Issue[]; accounts: Map<number, Account>; active?: Invite[]; invites: boolean
  refresh: () => Promise<void>
  loading: boolean; error: string; reload: () => void; begin: (member: Member, project?: number) => void
  visitProject: (id: number) => void; visitPermissions: (id: number) => void
}) {
  const { directory, projects, roleCatalog } = useApp()
  const userFilters = useBrowse('userFilters', defaults)
  const inviteFilters = useBrowse('inviteFilters', defaults)
  const [filters, setFilters] = invites ? inviteFilters : userFilters
  const [confirmation, confirm] = useState<Confirmation>()
  const [detail, inspect] = useBrowse<{ id: number; tab: DetailTab } | undefined>('userDetail', undefined)
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects])
  const assignments = useMemo(() => {
    const byOwner = new Map<number, Issue[]>()
    for (const issue of rows) {
      if (issue.state === 3) continue
      for (const id of ownerIds(issue)) {
        if (!byOwner.has(id)) byOwner.set(id, [])
        byOwner.get(id)!.push(issue)
      }
    }
    return byOwner
  }, [rows])
  const { query, scope, status } = filters
  const role = roleCatalog.some((r) => r.id === filters.role) ? filters.role : ''
  const term = query.trim().toLowerCase()
  const projectName = (id: number | null) => id === null ? '整个工作区' : names.get(id) ?? '项目 #' + id
  const matches = invites ? [] : directory.filter((m) => {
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
  const selected = directory.find((m) => m.id === detail?.id)
  const filtered = !!(query || scope || role || status)
  function filter(values: Partial<typeof defaults>) {
    setFilters({ ...filters, page: 1, ...values })
  }
  return <>
    <SearchForm className="user-filters" label={invites ? '邀请筛选' : '用户筛选'}
      onReset={() => setFilters(defaults)} onRefresh={refresh} loading={loading} refreshLabel="刷新用户和邀请">
      <SearchInput aria-label={invites ? '搜索邀请' : '搜索用户'}
        placeholder={invites ? '搜索姓名、账号、项目或邀请编号' : '搜索姓名、登录账号或编号'}
        value={query} onChange={query => filter({ query })} />
      <select aria-label="筛选角色" value={role} onChange={(e) => filter({ role: e.target.value })}>
        <option value="">全部角色</option>
        {roleCatalog.filter((r) => !invites || r.id !== roles[0]).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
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
    </SearchForm>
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
        <div role="cell" className="user-role">{roleCatalog.find((r) => r.id === i.role)?.name}</div>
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
            <UserIdentity member={m} account={account} inspect={() => inspect({ id: m.id, tab: 'home' })} />
          </div>
          <div role="cell" className="user-role">{m.roleName ?? m.role}</div>
          <div role="cell" className="user-scope">
            {!all && !granted.length ? <small>未分配项目</small> :
              <button title={all ? '整个工作区' : granted.join('、')} aria-label={'查看 ' + m.name + ' 的授权项目'}
                onClick={() => inspect({ id: m.id, tab: 'projects' })}>
                {all ? <><Layers size={15} />整个工作区</> : <>
                  <FolderKanban size={15} /><span className="truncate">{granted[0]}</span>
                  {granted.length > 1 && <small>+{granted.length - 1}</small>}
                </>}
              </button>}
          </div>
          <div role="cell" className="user-count">
            {open ? <button className="link" aria-label={m.name + ' 负责的未关闭缺陷 ' + open}
              onClick={() => inspect({ id: m.id, tab: 'home' })}>{open}</button> : '0'}
          </div>
          <div role="cell" className="user-status">{account ? <LoginStatus disabled={account.disabled} /> : '·'}</div>
          <div role="cell" className="user-actions">
            {isAdmin(m) ? <span title="管理员权限不可更改"><ShieldCheck size={16} />管理员</span> : <>
              <IconButton icon={UserRoundCog} name={'管理 ' + m.name + ' 的权限'} onClick={() => begin(m)} />
              <IconButton icon={account?.disabled ? CircleCheck : Ban} disabled={!account || !!error}
                name={(account?.disabled ? '启用账号 ' : '停用账号 ') + m.name}
                onClick={() => account && confirm({ member: m, account })} />
            </>}
          </div>
        </div>
      })}
    </div>}
    {!count && <div className="empty" role="status">
      {loading ? '加载中…' : error ? '暂时无法获取数据' :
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
    {selected && detail && <UserDetails key={selected.id} member={selected} account={accounts.get(selected.id)}
      accountError={error} rows={rows} tab={detail.tab} navigate={(tab) => inspect({ id: selected.id, tab })}
      visitProject={visitProject} close={() => inspect(undefined)}
      permissions={() => visitPermissions(selected.id)}
      edit={(project) => { inspect(undefined); begin(selected, project) }} />}
    {confirmation && <ConfirmAction action={confirmation} close={() => confirm(undefined)} reload={reload}
      count={'member' in confirmation ? assignments.get(confirmation.member.id)?.length ?? 0 : 0} />}
  </>
}
