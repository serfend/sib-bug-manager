import { useLayoutEffect, useRef, useState } from 'react'
import {
  Check, CircleCheck, CircleMinus, Columns3, CornerDownRight, FolderKanban,
  ListFilter, LockKeyhole, Search, SlidersHorizontal, UserRoundCog, UsersRound,
} from 'lucide-react'
import {
  accessLevel, canChange, canDeleteAttachment, canWrite, hasAccess, hasWorkspaceAccess, isAdmin, issueActionKeys,
  issueActions, issueScope, libraryAccess, roles,
} from '../../../../shared/permissions.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { useBrowse } from '../../core/journey'
import { useApp, type Member } from '../../core/workspace'
import { MenuItem, Modal, Popup } from '../../ui/controls'
import { LibraryAccessDialog, libraryLevels } from '../issues/library-access'
import { descriptions, Level } from './role-picker'
import { LoginStatus, matchesUser, UserIdentity, type Account } from './user-identity'

// Evaluate the same ownership checks as the issue and attachment controls.
const issueCapabilities = issueActionKeys.map((key) => ({
  name: issueActions[key][0], key,
  value: (m: Member) => {
    const scope = issueScope(m, key)
    if (key === 'deleteAttachment' && canDeleteAttachment(m, { user: m.id }) && !isAdmin(m)) return '仅本人上传'
    return scope === 'reported' ? '仅本人创建' : scope === 'all'
  },
}))
const management = [
  { name: '测试计划维护', value: (m: Member) => canChange(m, 'testPlan') },
  { name: '项目管理', value: (m: Member) => canChange(m, 'project') },
  { name: '用户与权限管理', value: isAdmin },
]
const capabilities = [...issueCapabilities.filter(({ key }) => ['edit', 'assign', 'accept'].includes(key)), ...management]

function Capability({ value }: { value: boolean | string }) {
  if (typeof value === 'string') return <span className="capability limited">{value}</span>
  return value ? <span className="capability allowed"><CircleCheck size={15} />允许</span> :
    <span className="capability"><CircleMinus size={15} />无权限</span>
}

// Role ceilings are independent of project grants, including for roles with no members.
const subject = (role: string): Member => ({ id: 0, name: '', role })

function RoleComparison({ current, close }: { current: string; close: () => void }) {
  const alternatives = roles.filter((role) => role !== current)
  const [comparison, compare] = useState(alternatives[0])
  return <Modal title="角色权限对比" close={close}>
    <div className="role-comparison">
      <label className="field">对比角色
        <select value={comparison} onChange={(e) => compare(e.target.value)}>
          {alternatives.map((role) => <option key={role}>{role}</option>)}
        </select>
      </label>
      <table aria-label="角色权限对比">
        <thead><tr><th scope="col">权限项</th>
          {roles.map((role) => <th key={role} scope="col" data-current={role === current} data-compare={role === comparison}>
            {role}<div><Level role={role} /></div>
          </th>)}
        </tr></thead>
        <tbody>{[
          { name: '查看与关注', value: (m: Member) => canChange(m, 'watch') },
          ...issueCapabilities,
          ...management,
        ].map(({ name, value }) => <tr key={name}>
          <th scope="row">{name}</th>
          {roles.map((role) => <td key={role} data-current={role === current} data-compare={role === comparison}>
            <Capability value={value(subject(role))} />
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <small>角色权限适用于已授权的项目。用例库可独立授权，观察员最多只读。管理员角色不可转授。</small>
  </Modal>
}

type Accounts = Map<number, Account>
export type PermissionSelection = { id?: number; query: string; role: string }
type Selection = { accounts: Accounts; selection: PermissionSelection; select: (next: PermissionSelection) => void }

function MemberPicker({ accounts, selection, select, onPick }: Selection & { onPick: () => void }) {
  const { directory } = useApp()
  const { query, role, id } = selection
  const active = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }) }, [id])
  const term = query.trim().toLowerCase()
  const matches = directory.filter((m) => (!role || m.role === role) && matchesUser(m, accounts.get(m.id), term))
  return <div className="permission-picker">
    <div className="permission-tools">
      <strong>工作区用户</strong><small>{matches.length}</small>
      <span className="grow" />
      <Popup trigger={<>{role || '全部角色'}<ListFilter size={15} /></>} name="按角色筛选用户"
        align="right" className={'permission-filter' + (role ? ' filtered' : '')}>
        {(close) => ['', ...roles].map((r) => <MenuItem key={r} selected={r === role}
          onClick={() => { select({ ...selection, role: r }); close() }}>{r || '全部角色'}</MenuItem>)}
      </Popup>
    </div>
    <label className="permission-search"><Search size={16} />
      <input type="search" aria-label="搜索授权用户" placeholder="搜索姓名、账号或编号"
        value={query} onChange={(e) => select({ ...selection, query: e.target.value })} />
    </label>
    <div className="permission-people">
      {matches.map((m) => <button key={m.id} aria-pressed={id === m.id} ref={id === m.id ? active : undefined}
        aria-label={'查看 ' + m.name + ' 的权限'} onClick={() => { select({ ...selection, id: m.id }); onPick() }}>
        <UserIdentity member={m} account={accounts.get(m.id)} size={32} picker />
        {accounts.get(m.id)?.disabled ? <LoginStatus disabled /> : <Level role={m.role} />}
      </button>)}
      {!matches.length && <div className="empty" role="status">没有匹配的用户
        <button className="link" onClick={() => select({ id, query: '', role: '' })}>清空筛选</button>
      </div>}
    </div>
  </div>
}

type EditRules = (project: number) => void

function ProjectPermissions({ member, editRules }: { member: Member; editRules: EditRules }) {
  const { projects } = useApp()
  const [libraryId, configure] = useState<number>()
  const [query, search] = useBrowse('projectSearch:' + member.id, '')
  const [scope, filter] = useBrowse('projectGrant:' + member.id, '')
  const admin = isAdmin(member)
  const library = projects.find((p) => p.id === libraryId)
  const entries = projectTree(projects).map(({ project, depth }) => ({
    project, depth, allowed: hasAccess(member, project.id),
    explicit: !admin && project.libraryPolicy?.grants[member.id] !== undefined,
  }))
  const count = entries.filter((row) => row.allowed).length
  const term = query.trim().toLowerCase()
  const visible = entries.filter(({ project, allowed, explicit }) =>
    (!term || project.name.toLowerCase().includes(term)) &&
    (!scope || (scope === 'rules' ? !!member.issueRules?.[project.id] : scope === 'library' ? explicit : scope === 'limited' ? allowed &&
      (!canWrite(member, project.id, 'issues') || !canWrite(member, project.id, 'tests')) : allowed === (scope === 'granted'))))
  return <section className="project-permissions">
    <div className="permission-tools">
      <h3>项目授权</h3>
      <small>{hasWorkspaceAccess(member) ? '整个工作区' : '指定项目'} · {count} / {projects.length}</small>
      <span className="grow" />
      {projects.length > 6 && <label className="permission-search"><Search size={15} />
        <input type="search" aria-label="搜索授权项目" placeholder="搜索项目" value={query}
          onChange={(e) => search(e.target.value)} />
      </label>}
      <select aria-label="筛选项目权限" value={scope} onChange={(e) => filter(e.target.value)}>
        <option value="">全部项目</option>
        <option value="granted">已授权项目</option>
        <option value="denied">未授权项目</option>
        <option value="limited">含只读模块</option>
        <option value="rules">自定义缺陷权限</option>
        <option value="library">独立库权限</option>
      </select>
    </div>
    <div className="permission-table" role="table" aria-label="项目与用例库权限">
      <div role="row" className="permission-columns">
        <span role="columnheader">项目名称</span><span role="columnheader">项目访问</span>
        <span role="columnheader">缺陷</span><span role="columnheader">测试</span>
        <span role="columnheader">用例库权限</span><span role="columnheader">操作</span>
      </div>
      {visible.map(({ project, depth, allowed, explicit }) => {
        const access = libraryAccess(member, project)
        return <div key={project.id} role="row">
          <div role="cell" style={{ paddingLeft: term || scope ? 0 : Math.min(depth, 4) * 12 }}>
            {depth && !term && !scope ? <CornerDownRight size={16} /> : <FolderKanban size={16} />}
            <span className="truncate" title={project.name}>{project.name}</span>
          </div>
          <div role="cell" className={allowed ? 'permitted' : 'dim'}>
            {allowed && <Check size={15} />}{allowed ? '已授权' : '未授权'}
          </div>
          {(['issues', 'tests'] as const).map((area) => <div role="cell" key={area} className="permission-module">
            {allowed && <><small>{area === 'issues' ? '缺陷' : '测试'}</small>
              {!canWrite(member, project.id, area) ? '只读' : area === 'issues' && !admin
                ? <button className="link rule-link" aria-label={'设置 ' + project.name + ' 的缺陷权限'}
                  onClick={() => editRules(project.id)}>
                  {member.issueRules?.[project.id] ? '自定义' : '读写'}<SlidersHorizontal size={13} />
                </button> : <span className="permitted">读写</span>}</>}
          </div>)}
          <div role="cell"><span className={access === 'none' ? 'dim' : ''}>{libraryLevels[access]}</span>
            {explicit ? <small className="explicit-grant">独立授权</small> : !admin && <small>继承项目</small>}
          </div>
          <div role="cell">
            {admin ? <LockKeyhole size={15} aria-label="管理员权限固定" /> :
              <button className="link" aria-label={'设置 ' + project.name + ' 的库权限'}
                onClick={() => configure(project.id)}><SlidersHorizontal size={14} />库权限</button>}
          </div>
        </div>
      })}
    </div>
    {!visible.length && <div className="empty" role="status">没有匹配的项目
      <button className="link" onClick={() => { filter(''); search('') }}>清空筛选</button>
    </div>}
    {library && !admin && <LibraryAccessDialog project={library} memberId={member.id}
      close={() => configure(undefined)} />}
  </section>
}

export function RoleOverview({ role, standalone = false }: { role: string; standalone?: boolean }) {
  const [comparing, compare] = useState(false)
  const member = subject(role)
  return <section className="permission-role">
    <div className="permission-tools">
      {standalone ? <><h2>{role}</h2><Level role={role} /></> :
        <><h3>角色权限上限</h3><span className="user-role">{role}<Level role={role} /></span></>}
      <span className="grow" />
      <button className="link" onClick={() => compare(true)}><Columns3 size={15} />角色对比</button>
    </div>
    {standalone && <p>{descriptions[accessLevel(role)]}</p>}
    <dl>{capabilities.map(({ name, value }) => <div key={name}>
      <dt>{name}</dt><dd><Capability value={value(member)} /></dd>
    </div>)}</dl>
    {comparing && <RoleComparison current={role} close={() => compare(false)} />}
  </section>
}

export function MemberPermissions({ member, account, editRules }: { member: Member; account?: Account; editRules: EditRules }) {
  return <>
    {account?.disabled && <p className="permission-disabled">此账号已停用，以下授权在重新启用后生效。</p>}
    <RoleOverview role={member.role} />
    <ProjectPermissions member={member} editRules={editRules} />
  </>
}

export function PermissionManagement({ accounts, selection, select, edit }: Selection & { edit: (m: Member, project?: number) => void }) {
  const { directory } = useApp()
  const [choosing, choose] = useState(false)
  const member = directory.find((m) => m.id === selection.id) ?? directory.find((m) => !isAdmin(m)) ?? directory[0]
  const account = accounts.get(member.id)
  const picker = <MemberPicker accounts={accounts} selection={{ ...selection, id: member.id }}
    select={select} onPick={() => choose(false)} />
  return <div className="permission-layout">
    <div className="permission-sidebar">{!choosing && picker}</div>
    <div className="permission-detail">
      <div className="permission-person">
        <UserIdentity member={member} account={account} size={44} />
        {account && <LoginStatus disabled={account.disabled} />}
        <button className="link switch-person" onClick={() => choose(true)}><UsersRound size={15} />切换用户</button>
        {isAdmin(member) ? <span className="fixed-admin"><LockKeyhole size={14} />管理员权限固定</span> :
          <button className="btn primary" onClick={() => edit(member)}><UserRoundCog size={16} />编辑权限</button>}
      </div>
      <MemberPermissions key={member.id} member={member} account={account} editRules={(id) => edit(member, id)} />
    </div>
    {choosing && <Modal title="切换用户" small close={() => choose(false)}>{picker}</Modal>}
  </div>
}
