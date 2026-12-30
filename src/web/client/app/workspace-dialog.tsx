import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Plus } from 'lucide-react'
import { accessLevel, isAdmin } from '../../../shared/permissions.mjs'
import { projectTree } from '../../../shared/project-tree.mjs'
import type { WorkflowKey } from '../../../shared/workspace-types'
import { ProfileField, WorkflowField, WorkflowRules } from '../ui/workflow-field'
import { useApp } from '../core/workspace'
import { PasswordDialog } from '../features/accounts/login'
import { SystemUpdate } from '../features/updates/system-update'
import { TeamTools } from '../features/issues/team-tools'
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
  seen,
}: ProjectDialogProps & {
  messages: Message[]
  seen: number
}) {
  const { user, project } = useApp()
  if (title === '分享' || (title === '邀请成员' && isAdmin(user)))
    return <InviteDialog key={project.id + user.role} close={close} share={title === '分享'} />
  if (title === '修改密码') return <PasswordDialog close={close} />
  if (title === '版本管理') return <VersionManagement key={project.id + user.role} close={close} />
  if (title === '工具下载') return <TeamTools key={user.id + user.role} close={close} />
  if (title === '邮件提醒' || title === '系统邮箱')
    return title === '系统邮箱' && !isAdmin(user) ? null : <MailDialog title={title} actor={user.id} close={close} />
  if (title === '系统更新' && isAdmin(user)) return <SystemUpdate actor={user.id} close={close} />
  if (title === '消息中心')
    return <MessageCenter title={title} close={close} messages={messages} seen={seen} />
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
        {project.workflow && project.workflow !== 'legacy' ? <WorkflowRules value={project.workflow} /> :
          <p>待处理 → 处理中 → 待验证 → 已关闭。验证不通过时退回处理中，已关闭的缺陷可重新打开。</p>}
        <p>测试工程师和项目管理员可验收所有可见缺陷。协作成员可验收自己创建的缺陷，观察员不能验收。</p>
        {!project.defectProfile && <p>未分配的缺陷开始处理时由操作人领取。</p>}
        <h3>项目范围</h3>
        <p>只有已获授权的项目成员可以查看缺陷与附件。管理员在项目成员中管理项目权限。</p>
      </Modal>
    )
  return (
    <ProjectDialog
      key={`${title}:${user.id}:${user.role}:${project.id}`}
      title={title}
      close={close}
      switchProject={switchProject}
    />
  )
}

function ProjectDialog({ title, close, switchProject }: ProjectDialogProps) {
  const { user, project, projects, change } = useApp()
  const settings = title === '项目设置'
  const admin = isAdmin(user)
  const formId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(settings ? project.name : '')
  const [workflow, selectWorkflow] = useState<WorkflowKey>(settings ? project.workflow ?? 'legacy' : 'legacy')
  const [defectProfile, selectProfile] = useState<'gsx' | undefined>(settings ? project.defectProfile : undefined)
  const [base, setBase] = useState(project)
  const [parentId, setParentId] = useState(
    settings ? project.parentId : title === '新建子项目' ? project.id : undefined,
  )
  const parents = projectTree(projects, settings ? project.id : undefined)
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
    if (admin && !locked) input.current?.focus()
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
    input.current?.focus()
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
      if (!input.current || result === undefined) return
      close()
      if (!settings) switchProject(result)
    })
  }
  return (
    <Modal
      title={settings && !admin ? '项目信息' : title}
      small
      close={close}
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            {busy ? '关闭窗口' : admin ? '取消' : '关闭'}
          </button>
          {admin && (
            <button type="submit" form={formId} className="btn primary" disabled={locked || invalidParent}>
              {!settings && <Plus size={16} />}
              {settings ? '保存' : parentId ? '创建子项目' : '创建项目'}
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
      <form id={formId} onSubmit={submit} aria-busy={busy}>
        <label className="field">
          项目名称
          <input
            ref={input}
            name="name"
            disabled={!admin || locked}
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
        {!settings && <WorkflowField value={workflow} select={selectWorkflow} disabled={locked} />}
        <ProfileField value={defectProfile} select={selectProfile} disabled={settings || locked} />
        {(settings || workflow !== 'legacy') && <WorkflowRules value={workflow} />}
      </form>
      {settings && <p>当前角色：{user.role} · {accessLevel(user.role)}</p>}
    </Modal>
  )
}
