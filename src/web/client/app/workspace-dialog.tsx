import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Plus } from 'lucide-react'
import { isAdmin } from '../../../shared/permissions.mjs'
import { projectTree } from '../../../shared/project-tree.mjs'
import type { WorkflowKey } from '../../../shared/workspace-types'
import { WorkflowFields, WorkflowNotice, WorkflowRules } from '../ui/workflow-field'
import { useApp, type Project } from '../core/workspace'
import { PasswordDialog } from '../features/accounts/login'
import { SystemUpdate } from '../features/updates/system-update'
import { VersionManagement } from '../features/release/version-management'
import { InviteDialog } from '../features/accounts/members'
import { useSubmission } from '../core/draft-guard'
import { MessageCenter, type Message } from '../features/notifications/message-center'
import { MailDialog } from '../features/notifications/mail-dialog'
import { Modal } from '../ui/controls'
import { Priority } from '../ui/issue-fields'

type ProjectDialogProps = {
  title: string
  close: () => void
  switchProject: (id: number) => void
}

export function WorkspaceDialog({
  title,
  close,
  switchProject,
  messages,
  isUnread,
}: ProjectDialogProps & {
  messages: Message[]
  isUnread: (event: Message['event']) => boolean
}) {
  const { user, project, change } = useApp()
  if (title === '分享' || (title === '邀请成员' && isAdmin(user)))
    return <InviteDialog key={project.id + user.role} close={close} share={title === '分享'} />
  if (title === '修改密码') return <PasswordDialog close={close} />
  if (title === '版本管理') return <VersionManagement key={project.id + user.role} close={close} />
  if (title === '邮件提醒' || title === '系统邮箱')
    return title === '系统邮箱' && !isAdmin(user) ? null : <MailDialog title={title} actor={user.id} close={close} />
  if (title === '系统更新' && isAdmin(user)) return <SystemUpdate actor={user.id} close={close} />
  if (title === '消息中心')
    return <MessageCenter title={title} close={close} messages={messages} isUnread={isUnread} />
  if (title === '帮助中心')
    return (
      <Modal title={title} close={close}>
        <h3>优先级约定</h3>
        {[
          '核心流程中断或数据有损，立即处理',
          '重要功能异常，本轮发布前解决',
          '一般缺陷，纳入迭代排期',
          '轻微视觉或体验问题，择期优化',
          ...(project.defectProfile === 'gsx' ? ['不影响当前使用，保留待评估'] : []),
        ].map((label, n) => (
          <p className="guide" key={n}>
            <Priority value={n} full />
            {label}
          </p>
        ))}
        <h3>流转与验收</h3>
        <WorkflowRules value={project.workflow ?? 'legacy'} />
        <p>缺陷验收范围由角色和项目权限共同决定。</p>
        {!project.defectProfile && <p>未分配的缺陷开始处理时由操作人领取。</p>}
        <h3>项目范围</h3>
        <p>只有已获授权的项目成员可以查看缺陷与附件。管理员在项目成员中管理项目权限。</p>
      </Modal>
    )
  return (
    <ProjectDialog
      key={`${title}:${user.id}:${user.role}:${project.id}`}
      project={project}
      change={change}
      title={title}
      close={close}
      saved={(id) => { if (title !== '项目设置') switchProject(id) }}
    />
  )
}

export function ProjectDialog({ title, close, saved, project, change, destination }: Omit<ProjectDialogProps, 'switchProject'> & {
  saved: (id: number) => void
  destination?: number | null
  project: Project
  change: ReturnType<typeof useApp>['change']
}) {
  const { user, projects } = useApp()
  const moving = title === '调整上级'
  const settings = title === '项目设置' || moving || title === '编辑项目'
  const admin = isAdmin(user)
  const formId = useId()
  const form = useRef<HTMLFormElement>(null)
  const [name, setName] = useState(settings ? project.name : '')
  const [workflow, selectWorkflow] = useState<WorkflowKey>(settings ? project.workflow ?? 'legacy' : 'legacy')
  const [defectProfile, selectProfile] = useState<'gsx' | undefined>(settings ? project.defectProfile : undefined)
  const [base, setBase] = useState(project)
  const [parentId, setParentId] = useState(
    moving && destination !== undefined ? destination ?? undefined :
      settings ? project.parentId : title === '新建子项目' ? project.id : undefined,
  )
  const parents = projectTree(projects, settings ? project.id : undefined)
  const descendants = projects.length - parents.length - 1
  const parentName = (id?: number) => projects.find((p) => p.id === id)?.name ?? '顶级项目'
  const invalidParent = parentId !== undefined && !parents.some((row) => row.project.id === parentId)
  const parentChanged = settings && project.parentId !== base.parentId
  const moved = settings && parentId !== base.parentId
  // A 409 can precede directory sync. Never offer the rejected snapshot for confirmation.
  const [rejected, setRejected] = useState<typeof project>()
  const [validation, report] = useState('')
  const [busy, save] = useSubmission()
  const conflict = admin && settings && (project.name !== base.name || parentChanged || !!rejected)
  const locked = busy || conflict
  const error = conflict ? '' : validation

  useLayoutEffect(() => {
    if (admin && !locked) form.current?.querySelector<HTMLElement>(moving ? 'select' : 'input')?.focus()
  }, [admin, locked])

  function confirmSettings() {
    if (!moved) setParentId(project.parentId)
    if (name === base.name) setName(project.name)
    setBase(project)
    setRejected(undefined)
    report('')
  }
  function invalid(message: string) {
    report(message)
    form.current?.querySelector('input')?.focus()
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!admin || locked || invalidParent) return
    const value = name.trim()
    if (!value) return invalid('请输入项目名称')
    if (settings && !moved && value === project.name) return invalid('项目名称未修改')
    if (projects.some((p) => p.name === value && (!settings || p.id !== project.id))) return invalid('项目名称已存在')
    return save(async () => {
      report('')
      const result = await change(
        settings
          ? {
              kind: 'rename', name: value, baseName: base.name,
              ...(moved && { parentId: parentId ?? null, baseParentId: base.parentId ?? null }),
            }
          : { kind: 'project', name: value, parentId, ...(workflow !== 'legacy' && { workflow }), defectProfile },
        settings ? (moved ? '已更新项目设置' : '已更新项目名称') : (parentId ? '已创建子项目' : '已创建项目'),
        settings ? () => setRejected(project) : undefined,
      )
      // A dismissed or replaced form no longer owns navigation, even if its write succeeded.
      if (!form.current || result === undefined) return
      close()
      saved(settings ? project.id : result)
    })
  }
  return (
    <Modal
      title={settings && !admin ? '项目信息' : title}
      small={moving}
      close={close}
      footer={
        <>
          {!settings && <WorkflowNotice />}
          <button type="button" className="btn" onClick={close}>
            {busy ? '关闭窗口' : admin ? '取消' : '关闭'}
          </button>
          {admin && (
            <button type="submit" form={formId} className="btn primary" disabled={locked || invalidParent || (moving && !moved)}>
              {!settings && <Plus size={16} />}
              {moving ? '确认移动' : settings ? '保存' : parentId ? '创建子项目' : '创建项目'}
            </button>
          )}
        </>
      }
    >
      {!busy && conflict && (
        <div role="alert" className="warning">
          {rejected === project ? (
            '保存冲突，草稿已保留。正在同步最新项目设置…'
          ) : (
            <>
              {parentChanged ? (
                <>
                  「<strong>{project.name}</strong>」的上级项目已变更，当前为「
                  <strong>{projects.find((p) => p.id === project.parentId)?.name ?? '无（顶级项目）'}</strong>」。
                </>
              ) : (
                <>项目名称已变更，最新名称为「<strong>{project.name}</strong>」。</>
              )}
              <p>你的草稿已保留，确认后可继续编辑。</p>
              <button type="button" className="btn" onClick={confirmSettings}>
                <Check size={14} />
                {parentChanged ? '确认最新设置' : '确认最新名称'}
              </button>
            </>
          )}
        </div>
      )}
      <form ref={form} id={formId} onSubmit={submit} aria-busy={busy} className={moving ? undefined : 'project-workflow-form'}>
        <label className="field">
          项目名称
          <input
            name="name"
            disabled={!admin || locked || moving}
            maxLength={18}
            value={settings && !admin ? project.name : name}
            aria-invalid={!!error}
            aria-describedby={error ? formId + '-error' : undefined}
            onChange={(e) => {
              setName(e.target.value)
              report('')
            }}
          />
        </label>
        {error && (
          <p id={formId + '-error'} role="alert" className="warning">
            {error}
          </p>
        )}
        {(admin || project.parentId !== undefined) && (
          <label className="field">
            上级项目
            <select
              name="parentId"
              disabled={!admin || locked}
              value={(admin ? parentId : project.parentId) ?? ''}
              onChange={(e) => {
                setParentId(e.target.value ? Number(e.target.value) : undefined)
                report('')
              }}
            >
              <option value="">无（顶级项目）</option>
              {invalidParent && <option value={parentId} disabled>原上级不可选，请重新选择</option>}
              {parents.map(({ project: p, depth }) => (
                <option key={p.id} value={p.id}>
                  {depth > 0 && '\u00a0\u00a0'.repeat(Math.min(depth, 6)) + '└ '}
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {(moving || moved) && !conflict && !invalidParent && <div className="project-move-preview" role="status">
          {moved && <div>{parentName(base.parentId)}<ArrowRight size={16} /><strong>{parentName(parentId)}</strong></div>}
          {descendants > 0 && <p>将同时移动 {descendants} 个下级项目。</p>}
          <p>移动不改变项目成员权限和缺陷归属。</p>
        </div>}
        {!moving && <WorkflowFields value={workflow} select={selectWorkflow} disabled={locked} readOnly={settings}
          profile={defectProfile} selectProfile={selectProfile} />}
      </form>
      {title === '项目设置' && <p>当前角色：{user.roleName ?? user.role}</p>}
    </Modal>
  )
}
