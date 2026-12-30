import { useState, useEffect, useRef, type FormEvent } from 'react'
import { ArrowRight, ChevronDown, Eye, EyeOff, LoaderCircle, LockKeyhole, LogOut, Mail, Plus, RotateCcw, Settings } from 'lucide-react'
import { isMailAddress } from '../../../../shared/mail-address.mjs'
import { canChange, isFounder } from '../../../../shared/permissions.mjs'
import { navigationMenus, menuTitle } from '../../../../shared/menu-catalog.mjs'
import type { WorkflowKey } from '../../../../shared/workspace-types'
import { WorkflowFields, WorkflowNotice } from '../../ui/workflow-field'
import { useApp, type Workspace } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import { calendarSettings, menuManagement, operationsManagement, systemConfig, systemLogs, systemManagement, toolManagement } from '../../core/navigation'
import { modelSettings, turnSettings } from '../../core/navigation'
import { CalendarSettings, MenuManagement, menuIcon, ModelSettings, openMenuLink, Operations, SystemLogs, TurnSettings } from '../system/menu'
import { TeamTools } from '../issues/team-tools'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { request, signOut, type SessionStatus } from './session'
import { AcceptInvite, InviteSummary, useInvitePreview } from './accept-invite'
import { SystemUpdate } from '../updates/system-update'
import { MailDialog } from '../notifications/mail-dialog'
import { EmailLoginForm } from './email-login'

function Logo() {
  return (
    <div className="sign-brand">
      <img src="/sib.svg" alt="" width={34} height={34} />
      SibTrack
    </div>
  )
}
export function NoProjects({ data, refresh }: { data: Workspace; refresh: () => Promise<void> }) {
  const admin = data.members.find((m) => m.id === data.actor && canChange(m, 'project'))
  const [name, setName] = useState('')
  const [workflow, selectWorkflow] = useState<WorkflowKey>('legacy')
  const [defectProfile, selectProfile] = useState<'gsx'>()
  const [error, setError] = useState('')
  const [busy, run] = useSubmission()
  const [created, setCreated] = useState(false)
  const [dialog, show] = useState<string>()
  const close = () => show(undefined)
  const locked = busy || created
  const menus = navigationMenus(data.menuCatalog)
  const system = menus.get(systemManagement)
  const management = menus.get(menuManagement)
  const blocked = !!dialog && menus.get(dialog)?.disabled
  useEffect(() => { if (blocked) show(undefined) }, [blocked])
  function recover() {
    return run(async () => {
      setError('')
      try {
        await request('changes', { kind: 'menu', action: 'recover', actor: data.actor, rev: data.menuCatalog?.rev ?? 0 },
          AbortSignal.timeout(20000))
      } catch (e) {
        setError(e instanceof Error && e.name === 'Error' ? e.message : '暂时无法连接服务器，请稍后重试')
      }
      await refresh()
    })
  }
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!admin || !name.trim() || locked) return
    return run(async () => {
      setError('')
      try {
        await request('changes', { kind: 'project', actor: admin.id, name: name.trim(),
          ...(workflow !== 'legacy' && { workflow }), defectProfile }, AbortSignal.timeout(20000))
        setCreated(true)
      } catch (e) {
        setError(e instanceof Error && e.name === 'Error' ? e.message : '暂时无法连接服务器，请稍后重试')
      }
      void refresh()
    })
  }
  return (
    <><main className="sign-page">
      <section>
        <Logo />
        {admin ? (
          <>
            <h1>创建首个项目</h1>
            <form onSubmit={create}>
              <label className="field">
                项目名称
                <input
                  autoFocus
                  required
                  maxLength={18}
                  placeholder="如：商城客户端"
                  disabled={locked}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    setError('')
                  }}
                />
              </label>
              <WorkflowFields value={workflow} select={selectWorkflow} disabled={locked}
                profile={defectProfile} selectProfile={selectProfile} />
              <WorkflowNotice />
              <div className="sign-feedback">{error && <p role="alert">{error}</p>}</div>
              <button className="btn primary" disabled={!name.trim() || locked} aria-busy={locked}>
                <Plus size={16} />
                {created ? '正在进入项目…' : busy ? '创建中…' : '创建项目'}
              </button>
            </form>
          </>
        ) : (
          <>
            <h1>暂无可访问的项目</h1>
            <p>请联系管理员为你的账号分配项目。</p>
            {error && <p role="alert">{error}</p>}
          </>
        )}
        {admin && !system?.hidden && <Popup className="btn" name={systemManagement} disabled={locked || system?.disabled}
          trigger={<><Settings size={16} />{systemManagement}<ChevronDown size={14} /></>}>
          {dismiss => [...menus.values()].filter(item => [systemManagement, systemConfig].includes(item.parent) && item.key !== systemConfig &&
            (![modelSettings, turnSettings].includes(item.key) || isFounder(admin)) && !item.hidden)
            .map(item => {
              const Icon = menuIcon(item)
              return <MenuItem key={item.key} disabled={item.disabled} onClick={() => {
                dismiss()
                if (item.url) openMenuLink(item.url)
                else show(item.key)
              }}><Icon size={16} /><span className="truncate" title={item.disabled ? '已禁用' : item.url ?? menuTitle(item)}>
                {menuTitle(item)}</span></MenuItem>
            })}
        </Popup>}
        {admin && (management?.hidden || management?.disabled) && <button className="btn" disabled={locked} onClick={recover}>
          <RotateCcw size={16} />恢复菜单管理入口
        </button>}
        <button className="btn" disabled={locked} onClick={() => show('邮件提醒')}>
          <Mail size={16} />邮件提醒
        </button>
        <button className="btn" disabled={busy} onClick={() => signOut().catch((e) => setError(e.message))}>
          <LogOut size={16} />
          退出登录
        </button>
      </section>
    </main>
    {admin && dialog === menuManagement && <Modal title={menuManagement} close={close}>
      <MenuManagement data={data} refresh={refresh} embedded />
    </Modal>}
    {admin && dialog === toolManagement && <TeamTools administrator={admin} close={close} />}
    {admin && dialog === calendarSettings && <Modal title={calendarSettings} close={close}>
      <CalendarSettings actor={admin.id} embedded />
    </Modal>}
    {admin && dialog === turnSettings && isFounder(admin) && <Modal title={turnSettings} close={close}>
      <TurnSettings actor={admin.id} embedded />
    </Modal>}
    {admin && dialog === modelSettings && <Modal title={modelSettings} close={close}>
      <ModelSettings actor={admin.id} embedded />
    </Modal>}
    {admin && dialog === '系统邮箱' && <MailDialog title="系统邮箱" actor={admin.id} close={close} />}
    {dialog === '邮件提醒' && <MailDialog title="邮件提醒" actor={data.actor} close={close} />}
    {admin && dialog === '系统更新' && <SystemUpdate actor={admin.id} close={close} />}
    {admin && dialog === operationsManagement && <Modal title={operationsManagement} close={close}>
      <Operations actor={admin.id} embedded />
    </Modal>}
    {admin && dialog === systemLogs && <Modal title={systemLogs} close={close}>
      <SystemLogs data={data} embedded />
    </Modal>}
    </>
  )
}

type LoginProps = { status: SessionStatus; entering: boolean; onSuccess: () => void }

export function Login({ status, entering, onSuccess }: LoginProps) {
  const [invite, setInvite] = useState(() => new URLSearchParams(location.hash.slice(1)).get('invite') ?? '')
  const [member, setMember] = useState(status.member)
  const { preview, loading, error: previewError } = useInvitePreview(invite, member)
  const [register, mode] = useState(!!invite)
  const [useCode, setUseCode] = useState(false)
  const [sending, setSending] = useState(false)
  const [login, setLogin] = useState('')
  const [email, setEmail] = useState('')
  const sent = useRef(new Map<string, number>())
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const [visible, showPassword] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const pending = useRef(false)
  const first = !status.initialized
  const join = first || register
  const byEmail = !join && useCode
  const preset = register && !first ? preview?.preset : undefined
  const checking = register && !first && loading
  const heading = first ? '创建团队空间' : register ? '加入团队' : '登录团队空间'
  const action = first ? '创建并登录' : register ? '接受邀请' : '登录'
  const progress = entering ? '正在进入工作空间…' : first ? '正在创建…' : register ? '正在加入…' : '正在登录…'
  function enter(project?: number | null) {
    history.replaceState(null, '', project ? '/team#project=' + project : '/team')
    onSuccess()
  }

  useEffect(() => {
    if (!form.current || checking || !matchMedia('(pointer: fine)').matches) return
    if (form.current.contains(document.activeElement)) return
    const fields = Array.from(form.current.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'))
    fields.find((field) => !field.value)?.focus()
  }, [join, checking, preset, byEmail])
  useEffect(() => {
    if (error && !join && matchMedia('(pointer: fine)').matches)
      form.current?.querySelector<HTMLInputElement>('[name="password"]')?.select()
  }, [error, join])

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending.current || checking) return
    const values = Object.fromEntries(new FormData(e.currentTarget))
    if (typeof values.login === 'string') values.login = values.login.trim()
    if (typeof values.code === 'string') values.code = values.code.trim().split('#invite=').pop()!
    return authenticate(values)
  }
  async function authenticate(values: object) {
    if (pending.current || sending) return
    pending.current = true
    report('')
    showPassword(false)
    setBusy(true)
    try {
      const path = join ? 'auth/register' : byEmail ? 'auth/email-login' : 'auth/login'
      const result = await request(path, values, AbortSignal.timeout(20000))
      if (!join && (loading || preview || previewError)) {
        pending.current = false
        setBusy(false)
        setMember(result.member)
        return
      }
    } catch (e) {
      pending.current = false
      if (e instanceof Error && e.name === 'Error') report(e.message)
      else if (e instanceof Error && e.name === 'TimeoutError') report('连接超时，请稍后重试')
      else report('连接失败，请检查网络后重试')
      setBusy(false)
      return
    }
    if (invite || location.hash.startsWith('#invite=')) return enter(preview?.project)
    onSuccess()
  }
  if (member && (loading || preview?.account || previewError)) {
    return (
      <main className="sign-page">
        <section>
          <Logo />
          {preview?.account ? (
            <AcceptInvite
              preview={preview}
              code={invite}
              entering={entering}
              enter={enter}
              switchAccount={(register) => {
                setMember(undefined)
                mode(register)
              }}
            />
          ) : previewError ? (
            <>
              <h1>无法打开邀请</h1>
              <p role="alert">{previewError}</p>
              <button className="btn" disabled={entering} onClick={() => enter()}>返回工作区</button>
            </>
          ) : <p role="status">正在加载邀请…</p>}
        </section>
      </main>
    )
  }
  return (
    <main className="sign-page">
      <section>
        <Logo />
        <h1>{heading}</h1>
        {preview && <InviteSummary preview={preview} />}
        {checking && <p role="status">正在加载邀请…</p>}
        {previewError && <p role="alert">{previewError}</p>}
        {!join && <div className="sign-method" role="group" aria-label="登录方式">
          {[false, true].map(code => <label key={String(code)}>
            <input type="radio" name="method" checked={code === byEmail} disabled={busy || sending}
              onChange={() => {
                if (!byEmail) {
                  const account = form.current?.querySelector<HTMLInputElement>('[name="login"]')?.value.trim() ?? ''
                  setLogin(account)
                  if (!email && isMailAddress(account)) setEmail(account)
                }
                showPassword(false)
                report('')
                setUseCode(code)
              }} />
            {code ? <Mail size={16} /> : <LockKeyhole size={16} />}
            {code ? '验证码登录' : '密码登录'}
          </label>)}
        </div>}
        {byEmail ? <EmailLoginForm available={!!status.emailLogin} email={email} setEmail={setEmail}
          sent={sent.current} sending={sending} setSending={setSending} busy={busy} progress={progress}
          error={error} report={report} authenticate={authenticate} /> :
        <form key={preset ? invite : join ? 'register' : 'login'} ref={form} onSubmit={submit} onInput={() => error && report('')}>
          {first && status.setupKey && (
            <label className="field">
              初始化密钥
              <input disabled={busy} type="password" autoComplete="off" name="key" required />
            </label>
          )}
          {preset ? <input type="hidden" name="code" value={invite} /> : join && !first && (
            <label className="field">
              邀请码
              <input
                disabled={busy}
                name="code"
                required
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                placeholder="邀请码或邀请链接"
                defaultValue={invite || ''}
                onChange={(e) => setInvite(e.target.value.trim().split('#invite=').pop()!)}
              />
            </label>
          )}
          {join && (
            <label className="field sign-identity">
              姓名
              {preset?.name && <LockKeyhole size={15} aria-hidden="true" />}
              <input
                disabled={busy || checking}
                readOnly={!!preset?.name}
                defaultValue={preset?.name}
                title={preset?.name}
                name="name"
                required
                maxLength={18}
                autoComplete={preset?.name ? 'off' : 'name'}
                placeholder="团队中显示的姓名"
              />
            </label>
          )}
          <label className="field sign-identity">
            登录账号
            {preset?.login && <LockKeyhole size={15} aria-hidden="true" />}
            <input
              disabled={busy || checking}
              readOnly={!!preset?.login}
              defaultValue={join ? preset?.login : login}
              title={preset?.login}
              autoComplete={preset?.login ? 'off' : 'username'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              name="login"
              required
              maxLength={80}
              placeholder="用户名或邮箱"
            />
          </label>
          <div className="field sign-password">
            <label htmlFor="sign-password">密码</label>
            <input
              id="sign-password"
              disabled={busy || checking}
              autoComplete={join ? 'new-password' : 'current-password'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              name="password"
              type={visible ? 'text' : 'password'}
              required
              maxLength={128}
              minLength={join ? 12 : 1}
              placeholder={join ? '至少 12 个字符' : '输入密码'}
            />
            <IconButton
              name={visible ? '隐藏密码' : '显示密码'}
              icon={visible ? EyeOff : Eye}
              disabled={busy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => showPassword(!visible)}
            />
          </div>
          {first && (
            <label className="field">
              首个项目名称（选填）
              <input disabled={busy} name="project" maxLength={18} placeholder="可在登录后创建" />
            </label>
          )}
          <div className="sign-feedback">{error && <p role="alert">{error}</p>}</div>
          <button type="submit" className="btn primary" aria-busy={busy} disabled={busy || checking} aria-live="polite">
            {busy ? progress : action}
            {busy ? <LoaderCircle className="sign-spinner" size={16} /> : <ArrowRight size={16} />}
          </button>
        </form>}
        {preset ? (
          <div className="sign-actions">
            <button className="link" disabled={busy} onClick={() => {
              setInvite('')
              showPassword(false)
              report('')
              history.replaceState(null, '', '/team')
            }}>更换邀请码</button>
            <button className="link" disabled={busy} onClick={() => location.replace('/team')}>
              {preview?.account ? '返回工作区' : '返回登录'}
            </button>
          </div>
        ) : !first && (
          <div className="sign-actions">
            <button
              className="link"
              disabled={busy || checking || sending}
              onClick={() => {
                if (pending.current) return
                mode(!register)
                setUseCode(false)
                showPassword(false)
                report('')
              }}
            >
              {register ? '已有账号，去登录' : '使用邀请码加入'}
            </button>
          </div>
        )}
      </section>
    </main>
  )
}

export function PasswordDialog({ close }: { close: () => void }) {
  const { user, toast } = useApp()
  const [busy, run] = useSubmission()
  const [error, report] = useState('')
  usePageGuard(busy ? { busy } : undefined)
  function dismiss() {
    if (!busy) close()
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const { oldPassword, password, confirmPassword } = Object.fromEntries(new FormData(form))
    if (password !== confirmPassword) {
      report('两次输入的密码不一致')
      return
    }
    return run(async () => {
      report('')
      try {
        await request('auth/password', { actor: user.id, oldPassword, password })
      } catch (e) {
        if (!form.isConnected) return
        const message = e instanceof Error && e.name === 'Error' ? e.message : ''
        const sensitive = [oldPassword, password].some(
          (value) => typeof value === 'string' && message.includes(value),
        )
        report(message && !sensitive ? message : '暂时无法确认密码是否已更新，请稍后重试')
        return
      }
      // The workspace can replace this dialog while the request is in flight.
      if (!form.isConnected) return
      toast('密码已更新，其他设备已退出登录')
      close()
    })
  }
  return (
    <Modal
      title="修改密码"
      small
      close={dismiss}
      footer={
        <>
          <button className="btn" disabled={busy} onClick={dismiss}>
            取消
          </button>
          <button className="btn primary" aria-busy={busy} disabled={busy} form="update-password">
            {busy ? '保存中…' : '保存修改'}
          </button>
        </>
      }
    >
      <form id="update-password" onSubmit={submit}>
        <label className="field">
          当前密码
          <input
            autoFocus
            disabled={busy}
            name="oldPassword"
            type="password"
            autoComplete="current-password"
            required
            maxLength={128}
          />
        </label>
        <label className="field">
          新密码
          <input
            disabled={busy}
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={128}
            placeholder="至少 12 个字符"
          />
        </label>
        <label className="field">
          确认新密码
          <input
            disabled={busy}
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            required
            maxLength={128}
          />
        </label>
        <small>修改后，其他设备将退出登录。</small>
        {error && (
          <p role="alert" className="warning">
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}
