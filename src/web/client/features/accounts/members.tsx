import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight, Check, CircleCheck, Clock3, ContactRound, Copy, FolderKanban, KeyRound, Layers, Link2,
  MessageCircle, RotateCw, ShieldCheck, SlidersHorizontal, UserPlus, UserRound, UserRoundCog, X,
} from 'lucide-react'
import { loginHint, loginId, nameHint, validLogin, validName } from '../../../../shared/account-identity.mjs'
import {
  canChat, canCollaborate, canWrite, canWriteArea, effectivePermissions, hasAccess, isAdmin, libraryAccess,
  roles, sameIssueRules, sameLimits, samePermissions,
} from '../../../../shared/permissions.mjs'
import { IssuePermissions } from './issue-permissions'
import { useApp, type Issue, type Member } from '../../core/workspace'
import { userManagement } from '../../core/navigation'
import { issueKey } from '../../../../shared/workspace.mjs'
import { menuTitle } from '../../../../shared/menu-catalog.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { MemberAvatar } from '../../ui/people'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { request } from './session'
import { roleChoices, RolePicker } from './role-picker'
import { useProjectPicker } from './project-picker'

const ForwardToChat = lazy(() => import('../chat/forward-issue'))

export type InvitePreset = { name?: string; login?: string }
export type Invite = { id: number; role: string; project: number | null; expires: number; preset?: InvitePreset }
type InviteError = { message: string; code?: string }

export function recipient(preset?: InvitePreset) {
  return [preset?.name, preset?.login].filter(Boolean).join(' · ') || '未指定用户'
}

function InviteFields({ name, login, disabled, error, change }: {
  name: string; login: string; disabled: boolean; error?: InviteError; change: (name: string, login: string) => void
}) {
  const fields = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (disabled || !error) return
    const input = fields.current?.querySelector<HTMLInputElement>('input[aria-invalid=true]')
    if (input) input.focus()
    else fields.current?.scrollIntoView({ block: 'nearest' })
  }, [disabled, error])
  const filled = !!(name.trim() || login.trim())
  return <div className="invite-fields" ref={fields}>
    <h3><UserRound size={17} />用户资料<small>选填</small></h3>
    <div className="invite-pair">
      <label className="field">姓名
        <input name="name" autoComplete="off" placeholder="团队中显示的姓名" disabled={disabled}
          aria-invalid={error?.code === 'name'} aria-errormessage="invite-error"
          maxLength={18} value={name} onChange={(e) => change(e.target.value, login)}
          onBlur={() => { if (name !== name.trim()) change(name.trim(), login) }} />
      </label>
      <label className="field">登录账号
        <input name="login" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          aria-invalid={error?.code === 'login'} aria-errormessage="invite-error"
          placeholder="用户名或邮箱" disabled={disabled} maxLength={80} value={login}
          onChange={(e) => change(name, e.target.value)}
          onBlur={() => { if (login !== loginId(login)) change(name, loginId(login)) }} />
      </label>
    </div>
    {error ? <p id="invite-error" role="alert">{error.message}</p> : <p className="invite-caption">
      {filled ? '仅限新账号。预设项不可修改，密码由本人设置。' :
        '两项都留空时，可自行填写或使用已有账号。'}
    </p>}
  </div>
}

function ShareLink({ label, link, busy }: { label: string; link: string; busy: boolean }) {
  const { toast } = useApp()
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      toast('无法自动复制，请选中链接复制')
    }
  }
  return (
    <div className="field">
      {label}
      <div className="share-link">
        <input aria-label={label} readOnly value={link} onFocus={(e) => e.target.select()} />
        <button className="btn" disabled={busy} onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? '已复制' : '复制链接'}
        </button>
      </div>
    </div>
  )
}

export function InviteDialog({ close, share = false, chooseProject = false, forOwner = false }: {
  close: () => void; share?: boolean; chooseProject?: boolean; forOwner?: boolean
}) {
  const { project, projects, user, toast, directory, roleCatalog, shareCurrent } = useApp()
  const [forward, setForward] = useState(false)
  const [projectId, setProject] = useState(project.id)
  const admin = isAdmin(user)
  const [authorizing, authorize] = useState(!share)
  const grant = admin && authorizing
  const [workspace, setWorkspace] = useState(false)
  const choices = roleChoices(roleCatalog, forOwner)
  const [role, setRole] = useState(() => share
    ? choices.find((r) => !Object.keys(effectivePermissions(roleCatalog, r.id)).length)?.id ?? ''
    : choices.find((r) => r.id === roles[1])?.id ?? choices[0]?.id ?? '')
  const selectedRole = choices.find((r) => r.id === role)
  const roleInfo = (id: string) => roleCatalog.find((r) => r.id === id)
  const [identity, setIdentity] = useState({ name: '', login: '' })
  const [formError, setFormError] = useState<InviteError>()
  const showList = !chooseProject && !forOwner
  const canPick = admin && showList && !share
  const [picking, pick] = useState(() => canPick && directory.some((m) => !hasAccess(m, project.id)))
  const [pending, setPending] = useState<(Invite & { code?: string })[] | undefined>(showList ? undefined : [])
  const [loading, setLoading] = useState(grant && showList && !picking)
  const [loadError, report] = useState('')
  const [busy, run] = useSubmission()
  const picker = useProjectPicker(canPick && picking, busy)
  const locked = loading || busy
  const target = workspace ? null : projectId
  const invitations = pending?.filter((i) => i.project === target) ?? []
  const created = invitations.find((i) => i.code)
  const team = location.origin + '/team'
  const direct = workspace ? team : team + '#project=' + project.id
  // A nested invitation must leave the issue editor's navigation guard in place.
  usePageGuard(!forOwner && busy ? { busy } : undefined)
  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    const { signal } = controller
    request('admin/invites', undefined, signal)
      .then((list: Invite[]) => {
        if (signal.aborted) return
        // The snapshot covers both scopes. Only exact matches keep a code generated in this dialog.
        const links = pending?.filter((i) => i.code)
        setPending(list.map(({ id, project, role, expires, preset }) => {
          const match = links?.find((i) =>
            i.id === id && i.project === project && i.role === role && i.expires === expires &&
            i.preset?.name === preset?.name && i.preset?.login === preset?.login,
          )
          return { id, project, role, expires, preset, code: match?.code }
        }))
        setLoading(false)
      })
      .catch((e) => {
        if (signal.aborted) return
        report(e.message)
        setLoading(false)
      })
    return () => controller.abort()
  }, [loading, pending])
  function refresh() {
    if (!admin || locked) return
    report('')
    setLoading(true)
  }
  function change(name: string, login: string) {
    setIdentity({ name, login })
    setFormError(undefined)
  }
  function submit(id?: number) {
    if (!grant || !pending || locked || (!id && !selectedRole)) return
    const name = identity.name.trim()
    const login = loginId(identity.login)
    if (!id && name && !validName(name)) return setFormError({ code: 'name', message: nameHint })
    if (!id && login && !validLogin(login)) return setFormError({ code: 'login', message: loginHint })
    return run(async () => {
      try {
        const actor = user.id
        const data = id
          ? await request('admin/revoke', { actor, id })
          : await request('admin/invites', {
              actor, role, ...(workspace ? { scope: 'workspace' } : { project: target }),
              ...(name && { name }), ...(login && { login }),
            })
        if (id) {
          setPending(pending.filter((i) => i.id !== id))
        } else {
          const invite = { id: data.id, code: data.code, expires: data.expires, preset: data.preset, project: target, role }
          setPending([invite, ...pending.filter((i) => i.id !== invite.id)])
          change('', '')
        }
      } catch (e) {
        if (!id && (name || login)) setFormError(e as InviteError)
        else toast((e as Error).message)
      }
    })
  }
  function dismiss() {
    if (!busy) close()
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  const title = forOwner ? '新增负责人' : chooseProject ? '邀请用户' : !share ? '邀请成员' : grant ? '邀请并授权' : '分享'
  if (share && forward && shareCurrent) return (
    <Suspense fallback={<Modal title="发送到会话" small close={close}><div className="empty">正在加载…</div></Modal>}>
      <ForwardToChat page={shareCurrent.key} close={close} />
    </Suspense>
  )
  const methods = canPick && <SelectionGroup className="tabs invite-methods" aria-label="邀请方式">
    <button disabled={busy} aria-pressed={picking} className={picking ? 'active' : ''} onClick={() => pick(true)}>
      <ContactRound size={16} />从用户管理选择
    </button>
    <button disabled={busy} aria-pressed={!picking} className={!picking ? 'active' : ''} onClick={() => {
      pick(false)
      if (!pending && !loadError) setLoading(true)
    }}>
      <Link2 size={16} />链接邀请
    </button>
  </SelectionGroup>
  if (picker) return <Modal title={title} close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className="btn primary" disabled={!picker.ready || busy}
      onClick={() => run(async () => { if (await picker.add()) close() })}>
      <UserPlus size={16} />{busy ? '正在添加…' : '添加到项目' + (picker.count ? ' (' + picker.count + ')' : '')}
    </button>
  </>}>
    {methods}
    {picker.content}
  </Modal>
  if (!showList && created) {
    return <Modal title={title} close={dismiss} footer={<>
      <button className="btn" onClick={() => setPending([])}><UserPlus size={16} />继续邀请</button>
      <button className="btn primary" onClick={dismiss}>完成</button>
    </>}>
      <div className="invite-result">
        <h3 role="status"><CircleCheck size={18} />邀请链接已生成</h3>
        <dl>
          <dt>受邀用户</dt><dd>{recipient(created.preset)}</dd>
          <dt>授权范围</dt><dd>{workspace ? '整个工作区' : projects.find((p) => p.id === projectId)?.name}</dd>
          <dt>成员角色</dt><dd>{roleInfo(created.role)?.name}</dd>
          <dt>到期时间</dt><dd>{new Date(created.expires).toLocaleString('zh-CN', { hour12: false })}</dd>
        </dl>
        <ShareLink label="邀请链接" link={team + '#invite=' + created.code} busy={locked} />
        {forOwner && <p>邀请链接需手动转发，未发送邮件。对方接受邀请后，可在负责人列表中选择。</p>}
        <p className="invite-caption">链接只能使用一次，关闭后无法再次复制。{local && '当前链接仅在本机可用。'}</p>
      </div>
    </Modal>
  }
  return (
    <Modal
      title={title}
      close={dismiss}
      small={!grant}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={dismiss}>
            {created || !grant ? '完成' : '取消'}
          </button>
          {admin && !grant && (
            <button className="btn" onClick={() => { authorize(true); setLoading(true) }}>
              <KeyRound size={15} />邀请并授权
            </button>
          )}
          {grant && !created && (
            <button className="btn primary" form="invite-details" disabled={!pending || locked || !selectedRole}>
              <KeyRound size={15} />
              生成邀请
            </button>
          )}
        </>
      }
    >
      {methods}
      {share && !grant && shareCurrent && !workspace && (
        <button type="button" className="btn share-current-page" aria-label="分享当前界面" onClick={() => setForward(true)}>
          <MessageCircle size={17} />分享当前界面
          <span className="grow truncate">{menuTitle(shareCurrent)}</span><ArrowUpRight size={16} />
        </button>
      )}
      {grant && !created && <>
        <form id="invite-details" onSubmit={(e) => { e.preventDefault(); void submit() }}>
          <InviteFields {...identity} disabled={busy} error={formError} change={change} />
        </form>
        <h3 className="invite-access"><ShieldCheck size={17} />授权设置</h3>
      </>}
      {!forOwner && <div className="share-scope" role="group" aria-label="分享范围">
        <button aria-pressed={!workspace} disabled={busy} onClick={() => setWorkspace(false)}>
          <FolderKanban size={16} />{chooseProject ? '指定项目' : '分享项目'}
        </button>
        <button aria-pressed={workspace} disabled={busy} onClick={() => setWorkspace(true)}>
          <Layers size={16} />{chooseProject ? '整个工作区' : '分享工作区'}
        </button>
      </div>}
      {!chooseProject && <strong className="invite-project">{workspace ? '整个工作区' : project.name}</strong>}
      {share && !grant && (
        <>
          <ShareLink key={direct} label={workspace ? '工作区链接' : '项目链接'} link={direct} busy={busy} />
          <p className="invite-caption">仅限已有权限的成员，访问范围不变。</p>
        </>
      )}
      {grant && (
        <>
          {workspace && <p className="warning">授权范围包括全部现有项目和今后新建的项目。</p>}
          {created ? (
            <>
              {created.preset && <div className="field invite-recipient">受邀用户　{recipient(created.preset)}</div>}
              <div className="field">成员角色　{roleInfo(created.role)?.name}</div>
              <ShareLink key={created.id} label="邀请链接" link={team + '#invite=' + created.code} busy={locked} />
            </>
          ) : (
            <div className={chooseProject && !workspace ? 'invite-grant-fields' : undefined}>
              {chooseProject && !workspace && <label className="field">授权项目
                <select disabled={busy} value={projectId} onChange={(e) => setProject(Number(e.target.value))}>
                  {projectTree(projects).map(({ project: p, depth }) =>
                    <option value={p.id} key={p.id}>{'　'.repeat(Math.min(depth, 6))}{p.name}</option>)}
                </select>
              </label>}
              <RolePicker label="成员角色" role={role} disabled={!pending || locked} onChange={setRole}
                collaboratorsOnly={forOwner} />
            </div>
          )}
          <p className="invite-caption invite-lifetime"><Clock3 size={14} />24 小时内有效，仅限一次。{local && '当前链接仅在本机可用。'}</p>
        </>
      )}
      {!grant && local && (
        <p className="invite-caption">当前链接仅在本机可用。</p>
      )}
      {grant && showList && (
        <div className="invite-heading">
          <h3 className="grow">待接受{pending && ' · ' + invitations.length}</h3>
          {loading && <small role="status">{pending ? '正在刷新…' : '正在加载邀请列表…'}</small>}
          <IconButton icon={RotateCw} name="刷新邀请列表" disabled={locked} onClick={refresh} />
        </div>
      )}
      {loadError && (
        <div className="warning" role="alert">
          邀请列表{pending ? '刷新' : '加载'}失败：{loadError}
          <button className="link" disabled={locked} onClick={refresh}>
            <RotateCw size={13} />
            重新加载
          </button>
        </div>
      )}
      {invitations.map((i) => (
        <div className="invite-row" key={i.id}>
          <div className="grow">
            {i.preset && <strong className="truncate" title={recipient(i.preset)}>{recipient(i.preset)}</strong>}
            <span>{roleInfo(i.role)?.name}</span>
          </div>
          <small>{new Date(i.expires).toLocaleString('zh-CN', { hour12: false })} 到期</small>
          <IconButton icon={X} name="撤销邀请" disabled={locked} onClick={() => submit(i.id)} />
        </div>
      ))}
    </Modal>
  )
}

export function MemberAccess({ rows }: { rows: Issue[] }) {
  const { user, members, go, project, message } = useApp()
  const canSend = canChat(user, project.id)
  const { begin, editor } = useMemberAccess(rows)
  const admin = isAdmin(user)
  return (
    <>
      {admin && <div className="user-meta">
        <strong>本项目 · {members.length}</strong><div className="grow" />
        <button className="link" onClick={() => go(userManagement)}>工作区账号与权限<ArrowUpRight size={15} /></button>
      </div>}
      {members.map((m) => (
        <div key={m.id} className="access-row">
          <MemberAvatar member={m} size={35} />
          <div className="access-person grow">
            <strong className="truncate">{m.name}</strong>
            {m.login && <small className="truncate" title={m.login}>{m.login}</small>}
          </div>
          <span className="access-role">{m.roleName ?? m.role}
            {canCollaborate(m) && m.readOnly?.[project.id] ? <span className="access-level">
              {{ issues: '缺陷只读', tests: '测试只读', all: '只读' }[m.readOnly[project.id]]}
            </span> : null}
          </span>
          <small>
            {isAdmin(m) ? '全部项目' : m.workspace ? '整个工作区' : (m.projects?.length ?? 1) + ' 个项目'}
          </small>
          {canSend && m.id !== user.id &&
            <IconButton name={'与' + m.name + '私聊'} icon={MessageCircle} onClick={() => message(m.id)} />}
          {admin && !isAdmin(m) ? (
            <IconButton name={'管理 ' + m.name + ' 的权限'} icon={UserRoundCog} onClick={() => begin(m)} />
          ) : <ShieldCheck size={16} />}
        </div>
      ))}
      {editor}
    </>
  )
}

export function AssignmentLinks({ issues }: { issues: Issue[] }) {
  const { projects, open } = useApp()
  return <div className="assignment-links">
    {issues.map((i) => <button key={i.id} onClick={() => open(i.id)}>
      <small>{projects.find((p) => p.id === i.project)?.name} · {issueKey(i.id)}</small>
      <span>{i.title}</span>
    </button>)}
  </div>
}

export function useMemberAccess(rows: Issue[], saved?: () => void) {
  const { user, projects, directory, toast, roleCatalog } = useApp()
  const roleInfo = (id: string) => roleCatalog.find((r) => r.id === id)
  function roleFields(id: string) {
    const role = roleInfo(id)
    return { role: id, roleName: role?.name, rolePermissions: effectivePermissions(roleCatalog, id) }
  }
  type Draft = Member & {
    base: Pick<Member, 'role' | 'workspace' | 'readOnly' | 'issueRules'> & { projects: number[] }
    roleOnly: boolean
    source: Member[]
    options: typeof projects
  }
  const [target, edit] = useState<Draft>()
  const [ruleProject, configure] = useState<number>()
  const [busy, run] = useSubmission()
  const [error, report] = useState('')
  const [conflict, setConflict] = useState('')
  const [query, search] = useState('')

  function unchanged(member: Member) {
    if (!target || target.base.role !== member.role || !!target.base.workspace !== !!member.workspace ||
        !sameLimits(target.base.readOnly, member.readOnly) ||
        !sameIssueRules(target.base.issueRules, member.issueRules)) return false
    if (member.workspace) return true
    const ids = new Set(member.projects)
    return ids.size === target.base.projects.length && target.base.projects.every((id) => ids.has(id))
  }
  const latest = target && directory.find((m) => m.id === target.id)
  // A manual reload after a 409 can be ahead of the directory received by the sync client.
  const changed = target && target.source !== directory && (!latest || !unchanged(latest) ||
    !roleInfo(target.role) || !samePermissions(target.rolePermissions, effectivePermissions(roleCatalog, target.role)))
  const staleMessage = '成员权限已变更，请重新载入最新权限'
  const warning = changed ? staleMessage : conflict
  const locked = busy || !!warning
  const blocked = target && !target.workspace
    ? rows.filter((i) => i.state !== 3 && !hasAccess(target, i.project) && ownerIds(i).includes(target.id)) : []
  const modified = !!target && !unchanged(target)
  const canSave = modified && !locked && !blocked.length
  usePageGuard(target ? { busy, modified } : undefined)
  const options = target?.source === directory ? target.options : projects
  const focused = options.find((p) => p.id === ruleProject)
  const retained = target && !target.workspace ? options.filter((p) =>
    (target.base.workspace || target.base.projects.includes(p.id)) &&
    !hasAccess(target, p.id) && libraryAccess(target, p) !== 'none') : []
  const term = query.trim().toLowerCase()

  function begin(member: Member, projectId?: number, options = projects, nextRole?: string) {
    if (isAdmin(member)) return
    const base = { role: member.role, projects: [...new Set(member.projects)], workspace: member.workspace,
      readOnly: member.readOnly, issueRules: member.issueRules }
    configure(projectId)
    edit({ ...member, ...base, base, source: directory, options,
      roleOnly: nextRole !== undefined, ...roleFields(nextRole ?? member.role) })
    search('')
    setConflict('')
    report('')
  }
  function beginRole(member: Member, role = member.role) {
    begin(member, undefined, projects, role)
  }
  function close() {
    if (canDiscard({ busy, modified })) edit(undefined)
  }
  function reload() {
    if (!target || busy) return
    if (!conflict && latest) return target.roleOnly ? beginRole(latest) : begin(latest)
    return run(async () => {
      report('')
      try {
        const snapshot = await request('sync?limit=1')
        if (snapshot.actor !== user.id) throw new Error('登录身份已变化，请刷新页面')
        const member = snapshot.members.find((m: Member) => m.id === target.id)
        if (!member || isAdmin(member)) throw new Error('该成员的权限已无法编辑')
        begin(member, undefined, snapshot.projects, target.roleOnly ? member.role : undefined)
      } catch (e) {
        report((e as Error).message)
      }
    })
  }
  function save() {
    if (!target || !canSave) return
    return run(async () => {
      report('')
      try {
        const { id, role, projects, base, workspace } = target
        const readOnly = target.readOnly && Object.fromEntries(Object.entries(target.readOnly)
          .filter(([id]) => hasAccess(target, Number(id))))
        // An explicit empty object clears saved rules; omission preserves them.
        const issueRules = target.issueRules && Object.fromEntries(Object.entries(target.issueRules)
          .filter(([id]) => hasAccess(target, Number(id))))
        await request('admin/member', { actor: user.id, id, role, workspace, projects: workspace ? [] : projects,
          readOnly, issueRules, base })
        edit(undefined)
        toast(target.roleOnly ? target.name + ' 的角色已调整为' + roleInfo(role)?.name : '成员权限已更新')
        saved?.()
      } catch (e) {
        // Open assignments also return 409, but do not invalidate this draft.
        if (e instanceof Error && 'code' in e && e.code === 'MEMBER_ACCESS_CHANGED') setConflict(staleMessage)
        else report((e as Error).message)
      }
    })
  }
  const editor = isAdmin(user) && target && (
        <Modal
          title={(target.roleOnly ? '调整角色 · ' : focused ? '缺陷权限 · ' : '成员权限 · ') + target.name}
          close={close}
          small={!focused}
          footer={
            <>
              <button className="btn" disabled={busy} onClick={close}>
                取消
              </button>
              <button className="btn primary" disabled={!canSave} onClick={save}>
                {target.roleOnly ? '保存角色' : '保存权限'}
              </button>
            </>
          }
        >
          {warning && (
            <div className="warning" role="alert">
              {warning}
              <p>重新载入将替换当前草稿。</p>
              <button className="btn" disabled={busy} onClick={reload}>
                <RotateCw size={14} />
                重新载入最新权限
              </button>
            </div>
          )}
          {focused ? <IssuePermissions key={focused.id} member={target} project={focused} locked={locked}
            back={() => configure(undefined)} update={(rules) => {
              const issueRules = { ...target.issueRules }
              if (Object.keys(rules).length) issueRules[focused.id] = rules
              else delete issueRules[focused.id]
              edit({ ...target, issueRules })
            }} /> : <>
          {target.roleOnly && <div className="role-current">
            <span className="user-role">当前角色：{roleInfo(target.base.role)?.name}</span>
            <span className="user-scope">{target.workspace ? <><Layers size={15} />整个工作区</> :
              <><FolderKanban size={15} />{target.base.projects.length} 个项目</>}</span>
          </div>}
          <RolePicker
            label="工作空间角色"
            disabled={locked}
            role={target.role}
            onChange={(role) => edit({ ...target, ...roleFields(role) })}
          />
          {!canCollaborate(target) && target.base.role !== target.role && (
            <p className="warning" role="status">
              保存后，该成员在所有授权项目中立即变为只读。已有缺陷不会自动转交，请另行安排负责人。
            </p>
          )}
          {target.roleOnly ? <p className="role-impact">保存后对所有授权项目生效，原有项目范围和单独设置的权限限制不变。</p> : <>
          <h3>可访问的项目 <small>{target.workspace ? options.length : target.projects?.length ?? 0} / {options.length}</small></h3>
          <label className="grant-project grant-all">
            <input
              type="checkbox"
              disabled={locked}
              checked={!!target.workspace}
              onChange={(e) => edit({ ...target, workspace: e.target.checked })}
            />
            整个工作区（含今后新建的项目）
          </label>
          {options.length > 6 && <label className="permission-search">
            <input type="search" aria-label="查找项目" placeholder="查找项目" value={query}
              onChange={(e) => search(e.target.value)} />
          </label>}
          <div className="grant-matrix">
            <div className="grant-columns"><span>项目访问</span><span>缺陷</span><span>测试</span><span>细分</span></div>
            {projectTree(options).filter(({ project: p }) => p.name.toLowerCase().includes(term)).map(({ project: p, depth }) => {
              const visible = hasAccess(target, p.id)
              return <div className="grant-columns" key={p.id}>
                <label className="grant-project" style={{ paddingLeft: term ? 0 : Math.min(depth, 3) * 10 }}>
                  <input type="checkbox" disabled={locked || target.workspace} checked={visible}
                    onChange={(e) => {
                      const ids = target.projects ?? []
                      edit({ ...target, projects: e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id) })
                    }} />
                  <span>{p.name}</span>
                </label>
                {(['issues', 'tests'] as const).map((area) => {
                  const writable = canWrite(target, p.id, area)
                  return <select key={area} aria-label={p.name + (area === 'issues' ? ' 缺陷权限' : ' 测试权限')}
                    disabled={!visible || locked || !canWriteArea(target, area)}
                    value={!visible ? 'none' : writable ? 'write' : 'read'}
                    data-writable={writable}
                    onChange={(e) => {
                      const other = area === 'issues' ? 'tests' : 'issues'
                      const readOnly = { ...target.readOnly }
                      const otherWritable = readOnly[p.id] !== 'all' && readOnly[p.id] !== other
                      if (e.target.value === 'read') readOnly[p.id] = otherWritable ? area : 'all'
                      else if (otherWritable) delete readOnly[p.id]
                      else readOnly[p.id] = other
                      edit({ ...target, readOnly })
                    }}>
                    {!visible && <option value="none">无权</option>}
                    <option value="read">只读</option>
                    <option value="write">读写</option>
                  </select>
                })}
                <IconButton icon={SlidersHorizontal} name={'设置 ' + p.name + ' 的缺陷权限'}
                  className={'icon-btn' + (target.issueRules?.[p.id] ? ' configured' : '')}
                  disabled={locked || !canWrite(target, p.id, 'issues')} onClick={() => configure(p.id)} />
              </div>
            })}
          </div>
          {term && !options.some((p) => p.name.toLowerCase().includes(term)) && <p>没有匹配的项目</p>}
          {!!retained.length && <p className="warning" role="status">
            移除项目后，仍可访问以下独立授权的用例库：{retained.map((p) => p.name).join('、')}。
          </p>}
          {!target.workspace && !target.projects?.length && (
            <p className="warning">未分配项目，保存后将退出该成员的现有会话。</p>
          )}
          </>}
          </>}
          {!!blocked.length && <div className="warning" role="alert">
            请先转交移除项目中的 {blocked.length} 条未关闭缺陷
            <AssignmentLinks issues={blocked} />
          </div>}
          {error && (
            <p className="warning" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )
  return { begin, beginRole, editor }
}
