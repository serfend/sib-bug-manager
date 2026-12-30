import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, Copy, FolderKanban, KeyRound, Layers, RotateCw, ShieldCheck, UserRoundCog, X } from 'lucide-react'
import { accessLevel, canCollaborate, hasAccess, isAdmin, libraryAccess, roles } from '../../../../shared/permissions.mjs'
import { useApp, type Issue, type Member } from '../../core/workspace'
import { userManagement } from '../../core/navigation'
import { issueKey } from '../../../../shared/workspace.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { IconButton, Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { request } from './session'
import { AccessGuide, Level, RolePicker } from './role-picker'

export type Invite = { id: number; role: string; project: number | null; expires: number }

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

export function InviteDialog({ close, share = false, chooseProject = false }: {
  close: () => void; share?: boolean; chooseProject?: boolean
}) {
  const { project, projects, user, toast } = useApp()
  const [projectId, setProject] = useState(project.id)
  const admin = isAdmin(user)
  const [authorizing, authorize] = useState(!share)
  const grant = admin && authorizing
  const [workspace, setWorkspace] = useState(false)
  const [role, setRole] = useState(share ? '观察员' : roles[1])
  const [pending, setPending] = useState<(Invite & { code?: string })[]>()
  const [loading, setLoading] = useState(grant)
  const [loadError, report] = useState('')
  const [busy, run] = useSubmission()
  const locked = loading || busy
  const target = workspace ? null : projectId
  const invitations = pending?.filter((i) => i.project === target) ?? []
  const created = invitations.find((i) => i.code)
  const team = location.origin + '/team'
  const direct = workspace ? team : team + '#project=' + project.id
  usePageGuard(busy ? { busy } : undefined)
  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    const { signal } = controller
    request('admin/invites', undefined, signal)
      .then((list: Invite[]) => {
        if (signal.aborted) return
        // The snapshot covers both scopes. Only exact matches keep a code generated in this dialog.
        const links = pending?.filter((i) => i.code)
        setPending(list.map(({ id, project, role, expires }) => {
          const match = links?.find((i) =>
            i.id === id && i.project === project && i.role === role && i.expires === expires,
          )
          return { id, project, role, expires, code: match?.code }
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
  function submit(id?: number) {
    if (!grant || !pending || locked) return
    return run(async () => {
      try {
        const actor = user.id
        const data = id
          ? await request('admin/revoke', { actor, id })
          : await request('admin/invites', { actor, role, ...(workspace ? { scope: 'workspace' } : { project: target }) })
        if (id) {
          setPending(pending.filter((i) => i.id !== id))
        } else {
          const invite = { id: data.id, code: data.code, expires: data.expires, project: target, role }
          setPending([invite, ...pending.filter((i) => i.id !== invite.id)])
        }
      } catch (e) {
        toast((e as Error).message)
      }
    })
  }
  function dismiss() {
    if (!busy) close()
  }
  return (
    <Modal
      title={!share ? '邀请成员' : grant ? '邀请并授权' : '分享'}
      close={dismiss}
      small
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
            <button className="btn primary" disabled={!pending || locked} onClick={() => submit()}>
              <KeyRound size={15} />
              生成邀请
            </button>
          )}
        </>
      }
    >
      <div className="share-scope" role="group" aria-label="分享范围">
        <button aria-pressed={!workspace} disabled={busy} onClick={() => setWorkspace(false)}>
          <FolderKanban size={16} />分享项目
        </button>
        <button aria-pressed={workspace} disabled={busy} onClick={() => setWorkspace(true)}>
          <Layers size={16} />分享工作区
        </button>
      </div>
      {chooseProject && !workspace ? (
        <label className="field invite-project">授权项目
          <select disabled={busy} value={projectId} onChange={(e) => setProject(Number(e.target.value))}>
            {projectTree(projects).map(({ project: p, depth }) =>
              <option value={p.id} key={p.id}>{'　'.repeat(Math.min(depth, 6))}{p.name}</option>)}
          </select>
        </label>
      ) : <strong className="invite-project">{workspace ? '整个工作区' : project.name}</strong>}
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
              <div className="field">成员角色　{created.role} <Level role={created.role} /></div>
              <ShareLink key={created.id} label="邀请链接" link={team + '#invite=' + created.code} busy={locked} />
            </>
          ) : (
            <RolePicker label="成员角色" role={role} disabled={!pending || locked} onChange={setRole} />
          )}
          <p className="invite-caption">邀请仅可使用一次，24 小时内有效。</p>
        </>
      )}
      {['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) && (
        <p className="invite-caption">当前链接仅在本机可用。</p>
      )}
      {grant && (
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
          <span title={accessLevel(i.role)}>{i.role}</span>
          <small>{new Date(i.expires).toLocaleString('zh-CN', { hour12: false })} 到期</small>
          <IconButton icon={X} name="撤销邀请" disabled={locked} onClick={() => submit(i.id)} />
        </div>
      ))}
    </Modal>
  )
}

export function MemberAccess({ rows }: { rows: Issue[] }) {
  const { user, members, go } = useApp()
  const { begin, editor } = useMemberAccess(rows)
  const admin = isAdmin(user)
  return (
    <>
      <AccessGuide />
      {admin && <div className="user-meta">
        <strong>本项目 · {members.length}</strong><div className="grow" />
        <button className="link" onClick={() => go(userManagement)}>工作区账号与权限<ArrowUpRight size={15} /></button>
      </div>}
      {members.map((m) => (
        <div key={m.id} className="access-row">
          <Avatar member={m} size={35} />
          <strong className="truncate">{m.name}</strong>
          <span className="access-role">{m.role} <Level role={m.role} /></span>
          <small>
            {isAdmin(m) ? '全部项目' : m.workspace ? '整个工作区' : (m.projects?.length ?? 1) + ' 个项目'}
          </small>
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
  const { user, projects, directory, toast } = useApp()
  type Draft = Member & {
    base: { role: string; projects: number[]; workspace?: boolean }
    source: Member[]
    options: typeof projects
  }
  const [target, edit] = useState<Draft>()
  const [busy, run] = useSubmission()
  const [error, report] = useState('')
  const [conflict, setConflict] = useState('')
  const [query, search] = useState('')

  function unchanged(member: Member) {
    if (!target || target.base.role !== member.role || !!target.base.workspace !== !!member.workspace) return false
    if (member.workspace) return true
    const ids = new Set(member.projects)
    return ids.size === target.base.projects.length && target.base.projects.every((id) => ids.has(id))
  }
  const latest = target && directory.find((m) => m.id === target.id)
  // A manual reload after a 409 can be ahead of the directory received by the sync client.
  const changed = target && target.source !== directory && (!latest || !unchanged(latest))
  const staleMessage = '成员权限已变更，请重新载入最新权限'
  const warning = changed ? staleMessage : conflict
  const locked = busy || !!warning
  const blocked = target && !target.workspace
    ? rows.filter((i) => i.owner === target.id && i.state !== 3 && !hasAccess(target, i.project)) : []
  const modified = !!target && !unchanged(target)
  const canSave = modified && !locked && !blocked.length
  usePageGuard(target ? { busy, modified } : undefined)
  const options = target?.source === directory ? target.options : projects
  const retained = target && !target.workspace ? options.filter((p) =>
    (target.base.workspace || target.base.projects.includes(p.id)) &&
    !hasAccess(target, p.id) && libraryAccess(target, p) !== 'none') : []
  const term = query.trim().toLowerCase()

  function begin(member: Member, options = projects) {
    const base = { role: member.role, projects: [...new Set(member.projects)], workspace: member.workspace }
    edit({ ...member, ...base, base, source: directory, options })
    search('')
    setConflict('')
    report('')
  }
  function close() {
    if (canDiscard({ busy, modified })) edit(undefined)
  }
  function reload() {
    if (!target || busy) return
    if (!conflict && latest) return begin(latest)
    return run(async () => {
      report('')
      try {
        const snapshot = await request('sync?limit=1')
        if (snapshot.actor !== user.id) throw new Error('登录身份已变化，请刷新页面')
        const member = snapshot.members.find((m: Member) => m.id === target.id)
        if (!member || isAdmin(member)) throw new Error('该成员的权限已无法编辑')
        begin(member, snapshot.projects)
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
        await request('admin/member', { actor: user.id, id, role, workspace, projects: workspace ? [] : projects, base })
        edit(undefined)
        toast('成员权限已更新')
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
          title={'成员权限 · ' + target.name}
          close={close}
          small
          footer={
            <>
              <button className="btn" disabled={busy} onClick={close}>
                取消
              </button>
              <button className="btn primary" disabled={!canSave} onClick={save}>
                保存权限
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
          <RolePicker
            label="工作空间角色"
            disabled={locked}
            role={target.role}
            onChange={(role) => edit({ ...target, role })}
          />
          {!canCollaborate(target) && target.base.role !== target.role && (
            <p className="warning" role="status">
              保存后，该成员在所有授权项目中立即变为只读。已有缺陷不会自动转交，请另行安排负责人。
            </p>
          )}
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
          {projectTree(options).filter(({ project: p }) => p.name.toLowerCase().includes(term)).map(({ project: p, depth }) => (
            <label key={p.id} className="grant-project" style={{ marginLeft: term ? 0 : Math.min(depth, 6) * 16 }}>
              <input
                type="checkbox"
                disabled={locked || target.workspace}
                checked={!!target.workspace || !!target.projects?.includes(p.id)}
                onChange={(e) => {
                  const ids = target.projects || []
                  edit({
                    ...target,
                    projects: e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id),
                  })
                }}
              />
              {p.name}
            </label>
          ))}
          {term && !options.some((p) => p.name.toLowerCase().includes(term)) && <p>没有匹配的项目</p>}
          {!!retained.length && <p className="warning" role="status">
            移除项目后，仍可访问以下独立授权的用例库：{retained.map((p) => p.name).join('、')}。
          </p>}
          {!target.workspace && !target.projects?.length && (
            <p className="warning">未分配项目，保存后将退出该成员的现有会话。</p>
          )}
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
  return { begin, editor }
}
