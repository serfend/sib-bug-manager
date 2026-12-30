import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ContactRound, Copy, IdCard, LockKeyhole, Pencil, RotateCw, TextAlignStart } from 'lucide-react'
import { profileError, profileFields } from '../../../../shared/user-profile.mjs'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { DepartmentInput } from '../../ui/department-picker'
import { Avatar } from '../../ui/people'
import { departmentOptions, useTransfers } from '../issues/use-transfers'
import { AvatarEditor } from './avatar-editor'
import { request } from './session'
import './user-profile.css'

type Field = keyof typeof profileFields
type Fields = Record<Field, string>
type Profile = Fields & { rev: number; updated: number }
type AccountProfile = { login: string; profile: Profile | null }
const keys = Object.keys(profileFields) as Field[]
const hints: Fields = {
  department: '所在团队或部门', position: '工作职位', email: '工作邮箱', phone: '手机号或座机号码',
  bio: '介绍一下工作职责、擅长的领域或协作偏好',
}

function ProfileEditor({ member, account, close, save, reload }: {
  member: Member; account: AccountProfile; close: () => void; save: (value: Profile) => void; reload: (resume: boolean) => void
}) {
  const { user } = useApp()
  const { departmentSource } = useTransfers(true, true)
  const formId = useId()
  const form = useRef<HTMLFormElement>(null)
  const [busy, run] = useSubmission()
  const [avatarOpen, showAvatar] = useState(false)
  const [draft, change] = useState<Fields>(() =>
    Object.fromEntries(keys.map((key) => [key, account.profile?.[key] ?? ''])) as Fields)
  const [invalid, mark] = useState<Field>()
  const [failure, report] = useState<{ message: string; conflict: boolean }>()
  const modified = keys.some((key) => draft[key].trim() !== (account.profile?.[key] ?? ''))
  usePageGuard(avatarOpen ? undefined : { busy, modified })
  function cancel() {
    if (!canDiscard({ busy, modified })) return
    if (failure?.conflict) reload(false)
    else close()
  }
  function submit() {
    if (!modified || failure?.conflict) return
    const field = keys.find((key) => profileError(key, draft[key]))
    if (field) {
      mark(field)
      form.current?.querySelector<HTMLElement>('[name="' + field + '"]')?.focus()
      return
    }
    void run(async () => {
      report(undefined)
      try {
        save(await request('auth/profile', {
          actor: user.id, id: member.id, rev: account.profile?.rev ?? 0, fields: draft,
        }, AbortSignal.timeout(15000)))
      } catch (error) {
        const response = error instanceof Error && 'code' in error ? error : null
        report({ message: response?.message || '保存失败，请稍后重试', conflict: response?.code === 'PROFILE_CHANGED' })
      }
    })
  }
  return createPortal(<Modal title="编辑用户资料" close={cancel} footer={<>
    <button className="btn" disabled={busy} onClick={cancel}>取消</button>
    {failure?.conflict ? <button className="btn primary" onClick={() => {
      if (canDiscard({ busy, modified })) reload(true)
    }}><RotateCw size={15} />重新载入</button> :
      <button className="btn primary" form={formId} disabled={busy || !modified} aria-busy={busy}>
        <Check size={16} />{busy ? '保存中…' : '保存资料'}
      </button>}
  </>}>
    <form className="profile-editor" ref={form} id={formId} noValidate
      onSubmit={(e) => { e.preventDefault(); submit() }}>
      <div className="profile-editor-person">
        <Avatar member={member} size={40} />
        <div className="grow"><strong className="truncate">{member.name}</strong>
          <small className="truncate" title={account.login}>{account.login}</small>
        </div>
        <button type="button" className="link" disabled={busy} onClick={() => showAvatar(true)}>更换头像</button>
      </div>
      {keys.map((key) => {
        const { label, max } = profileFields[key]
        const error = invalid === key && profileError(key, draft[key])
        if (key === 'department') return <div key={key} className="field">{label}
          <DepartmentInput label={label} name={key} value={draft.department} disabled={busy} maxLength={max}
            placeholder={hints.department} aria-invalid={!!error} aria-describedby={error ? formId + key : undefined}
            onChange={department => change({ ...draft, department })} {...departmentOptions(departmentSource)} />
          {error && <span id={formId + key} role="alert">{error}</span>}
        </div>
        const props = {
          name: key, value: draft[key], disabled: busy, maxLength: max, placeholder: hints[key],
          'aria-label': label, 'aria-invalid': !!error, 'aria-describedby': error ? formId + key : undefined,
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            change({ ...draft, [key]: e.target.value }),
        }
        return <label key={key} className="field">
          {label}
          {key === 'bio' ? <>
            <small>{draft.bio.length} / {max}</small>
            <textarea {...props} rows={3} />
          </> : <input {...props} type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'} autoComplete="off" />}
          {error && <span id={formId + key} role="alert">{error}</span>}
        </label>
      })}
      <small className="profile-privacy"><LockKeyhole size={14} />部门、职位、联系方式和简介仅本人和管理员可见</small>
      {failure && <div role="alert" ref={(el) => { el?.scrollIntoView({ block: 'nearest' }) }}>{failure.message}</div>}
    </form>
    {avatarOpen && <AvatarEditor member={member} close={() => showAvatar(false)} />}
  </Modal>, document.body)
}

function Detail({ label, value, copy }: { label: string; value?: string; copy?: boolean }) {
  const { toast } = useApp()
  async function copyValue(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast('已复制' + label)
    } catch {
      toast('复制失败，请手动复制' + label)
    }
  }
  return <div>
    <dt>{label}</dt>
    <dd>{value ? <>
      <span>{value}</span>
      {copy && <IconButton name={'复制' + label} icon={Copy} onClick={() => copyValue(value)} />}
    </> : <span className="dim">未填写</span>}</dd>
  </div>
}

export function UserProfile({ member, actions }: { member: Member; actions?: ReactNode }) {
  const { toast } = useApp()
  const [account, setAccount] = useState<AccountProfile>()
  const [attempt, retry] = useState(0)
  const [failed, fail] = useState(false)
  const [editing, edit] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    request('auth/profile?id=' + member.id, undefined, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
      .then((data) => { if (!signal.aborted) setAccount(data) })
      .catch(() => { if (!signal.aborted) fail(true) })
    return () => controller.abort()
  }, [member.id, attempt])
  function reload(resume: boolean) {
    edit(resume)
    fail(false)
    setAccount(undefined)
    retry(attempt + 1)
  }
  if (failed) return <div className="empty" role="alert">用户资料加载失败
    <button className="link" onClick={() => reload(editing)}><RotateCw size={15} />重新加载</button>
  </div>
  if (!account) return <div className="empty" role="status">正在加载用户资料…</div>
  const { profile } = account
  return <div className="user-profile">
    <section>
      <div className="profile-block-title">
          <h3 className="grow"><IdCard size={18} />基本信息</h3>
          {actions}
        <button className="btn" onClick={() => edit(true)}><Pencil size={15} />编辑资料</button>
      </div>
      <dl>
        <Detail label="姓名" value={member.name} />
        <Detail label="登录账号" value={account.login} copy />
        <Detail label="部门" value={profile?.department} />
        <Detail label="职位" value={profile?.position} />
      </dl>
    </section>
    <section>
      <h3><ContactRound size={18} />联系方式</h3>
      <dl>
        <Detail label="联系邮箱" value={profile?.email} copy />
        <Detail label="联系电话" value={profile?.phone} copy />
      </dl>
    </section>
    <section>
      <h3><TextAlignStart size={18} />个人简介</h3>
      <div className="profile-intro">{profile?.bio || <span className="dim">暂未填写个人简介</span>}</div>
    </section>
    <div className="profile-footnote">
      <small className="profile-privacy"><LockKeyhole size={14} />补充资料仅本人和管理员可见</small>
      {profile && <small>更新于 {stamp(profile.updated)}</small>}
    </div>
    {editing && <ProfileEditor member={member} account={account} close={() => edit(false)} reload={reload}
      save={(profile) => {
        setAccount({ ...account, profile })
        edit(false)
        toast('用户资料已保存')
      }} />}
  </div>
}
