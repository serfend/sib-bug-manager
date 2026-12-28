import { useEffect, useState } from 'react'
import { Check, Copy, KeyRound, RotateCw, ShieldCheck, UserRoundCog, X } from 'lucide-react'
import { accessLevel, canCollaborate, hasAccess, isAdmin, roles } from '../../../../shared/permissions.mjs'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { request } from './session'
import { AccessGuide, Level, RolePicker } from './role-picker'

type Invite = { id: number; role: string; project: number; expires: number }

export function InviteDialog({ close }: { close: () => void }) {
  const { project, user, toast } = useApp()
  const [role, setRole] = useState(roles[1])
  const [pending, setPending] = useState<(Invite & { code?: string })[]>()
  const [loadError, report] = useState('')
  const [busy, run] = useSubmission()
  const [copied, setCopied] = useState(false)
  const loading = !pending && !loadError
  const invitations = pending?.filter((i) => i.project === project.id) ?? []
  const created = invitations.find((i) => i.code)
  const link = created && location.origin + '/team#invite=' + created.code
  usePageGuard(busy ? { busy } : undefined)
  useEffect(() => {
    // The snapshot covers all projects. Finish loading it before accepting any writes.
    if (!loading) return
    let stopped = false
    request('admin/invites')
      .then((list) => {
        if (!stopped) setPending(list)
      })
      .catch((e) => {
        if (!stopped) report(e.message)
      })
    return () => {
      stopped = true
    }
  }, [loading])
  function submit(id?: number) {
    if (!pending) return
    return run(async () => {
      try {
        const data = await request(id ? 'admin/revoke' : 'admin/invites', {
          actor: user.id,
          id,
          project: project.id,
          role,
        })
        if (id) {
          setPending(pending.filter((i) => i.id !== id))
        } else {
          const invite = { id: data.id, code: data.code, expires: data.expires, project: project.id, role }
          setCopied(false)
          // SQLite can reuse the ID of an invite consumed since the initial load.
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
      title="邀请成员"
      close={dismiss}
      small
      footer={
        <>
          <button className="btn" disabled={busy} onClick={dismiss}>
            {created ? '完成' : '取消'}
          </button>
          {!created && (
            <button className="btn primary" disabled={!pending || busy} onClick={() => submit()}>
              <KeyRound size={15} />
              生成邀请
            </button>
          )}
        </>
      }
    >
      <div className="field">
        项目<strong className="invite-project">{project.name}</strong>
      </div>
      {!link ? (
        <RolePicker label="成员角色" role={role} disabled={!pending || busy} onChange={setRole} />
      ) : (
        <>
          <div className="field">成员角色　{created.role} <Level role={created.role} /></div>
          <label className="field">
            邀请链接
            <input readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
          <button
            className="btn primary"
            disabled={busy}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link)
                setCopied(true)
              } catch {
                toast('无法自动复制，请选中邀请链接复制')
              }
            }}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? '已复制' : '复制链接'}
          </button>
        </>
      )}
      <p className="invite-caption">
        邀请仅可使用一次，24 小时内有效。
        {['127.0.0.1', 'localhost'].includes(location.hostname) ? '当前链接仅在本机可用。' : ''}
      </p>
      {loading && <p role="status">正在加载邀请列表…</p>}
      {loadError && (
        <div className="warning" role="alert">
          邀请列表加载失败：{loadError}
          <button className="link" onClick={() => report('')}>
            <RotateCw size={13} />
            重新加载
          </button>
        </div>
      )}
      {invitations.length > 0 && <h3>待接受 · {invitations.length}</h3>}
      {invitations.map((i) => (
        <div className="invite-row" key={i.id}>
          <span title={accessLevel(i.role)}>{i.role}</span>
          <small>{new Date(i.expires).toLocaleString('zh-CN', { hour12: false })} 到期</small>
          <IconButton icon={X} name="撤销邀请" disabled={busy} onClick={() => submit(i.id)} />
        </div>
      ))}
    </Modal>
  )
}

export function MemberAccess() {
  const { user, projects, directory, toast, project } = useApp()
  type Draft = Member & {
    base: { role: string; projects: number[]; workspace?: boolean }
    source: Member[]
    options: typeof projects
  }
  const [target, edit] = useState<Draft>()
  const [busy, run] = useSubmission()
  const [all, setAll] = useState(false)
  const [error, report] = useState('')
  const [conflict, setConflict] = useState('')
  usePageGuard(busy ? { busy } : undefined)
  const admin = isAdmin(user)
  const members = directory.filter((m) => (admin && all) || hasAccess(m, project.id))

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
  const canSave = !!target && !locked && !unchanged(target)

  function begin(member: Member, options = projects) {
    const base = { role: member.role, projects: [...new Set(member.projects)], workspace: member.workspace }
    edit({ ...member, ...base, base, source: directory, options })
    setConflict('')
    report('')
  }
  function close() {
    if (!busy) edit(undefined)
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
      } catch (e) {
        // Open assignments also return 409, but do not invalidate this draft.
        if (e instanceof Error && 'code' in e && e.code === 'MEMBER_ACCESS_CHANGED') setConflict(staleMessage)
        else report((e as Error).message)
      }
    })
  }
  return (
    <>
      <AccessGuide />
      <div className="tabs">
        <button className={!all ? 'active' : ''} onClick={() => setAll(false)}>
          项目成员
        </button>
        {admin && (
          <button className={all ? 'active' : ''} onClick={() => setAll(true)}>
            全部账号
          </button>
        )}
      </div>
      {members.map((m) => (
        <div key={m.id} className="access-row">
          <Avatar member={m} size={35} />
          <strong className="truncate">{m.name}</strong>
          <span className="access-role">{m.role} <Level role={m.role} /></span>
          <small>
            {isAdmin(m)
              ? '全部项目'
              : m.workspace ? '整个工作区' : m.projects?.length
                ? m.projects.length + ' 个项目'
                : '未分配项目'}
          </small>
          {admin && !isAdmin(m) ? (
            <IconButton
              name={'管理 ' + m.name + ' 的权限'}
              icon={UserRoundCog}
              onClick={() => begin(m)}
            />
          ) : (
            <ShieldCheck size={16} />
          )}
        </div>
      ))}
      {admin && target && (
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
          <h3>可访问的项目</h3>
          <label className="grant-project grant-all">
            <input
              type="checkbox"
              disabled={locked}
              checked={!!target.workspace}
              onChange={(e) => edit({ ...target, workspace: e.target.checked })}
            />
            整个工作区（含今后新建的项目）
          </label>
          {(target.source === directory ? target.options : projects).map((p) => (
            <label key={p.id} className="grant-project">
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
          {!target.workspace && !target.projects?.length && (
            <p className="warning">未分配项目，保存后将退出该成员的现有会话。</p>
          )}
          {error && (
            <p className="warning" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
    </>
  )
}
