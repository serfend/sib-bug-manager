import { useState, useEffect, useRef, type FormEvent } from 'react'
import { ArrowRight, LogOut, Plus } from 'lucide-react'
import { canChange } from '../../../../shared/permissions.mjs'
import { useApp, type Workspace } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { loadSessionStatus, request, signOut, type SessionStatus } from './session'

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
  const [error, setError] = useState('')
  const [busy, run] = useSubmission()
  const [created, setCreated] = useState(false)
  const locked = busy || created
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!admin || !name.trim() || locked) return
    return run(async () => {
      setError('')
      try {
        await request('changes', { kind: 'project', actor: admin.id, name: name.trim() }, AbortSignal.timeout(20000))
        setCreated(true)
      } catch (e) {
        setError(e instanceof Error && e.name === 'Error' ? e.message : '暂时无法连接服务器，请稍后重试')
      }
      void refresh()
    })
  }
  return (
    <main className="sign-page">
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
        <button className="btn" disabled={busy} onClick={() => signOut().catch((e) => setError(e.message))}>
          <LogOut size={16} />
          退出登录
        </button>
      </section>
    </main>
  )
}
export function Login() {
  const invite = new URLSearchParams(location.hash.slice(1)).get('invite')
  const [status, setStatus] = useState<SessionStatus>()
  const [register, mode] = useState(!!invite)
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    loadSessionStatus(signal)
      .then((status) => {
        if (!signal.aborted) setStatus(status)
      })
      .catch(() => {
        if (!signal.aborted) report('无法连接工作空间')
      })
    return () => controller.abort()
  }, [])
  const first = status && !status.initialized
  const join = first || register
  const heading = first ? '创建团队空间' : register ? '加入团队' : '登录团队空间'
  const action = first ? '创建并登录' : register ? '接受邀请' : '登录'
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending.current) return
    const values = Object.fromEntries(new FormData(e.currentTarget))
    if (typeof values.code === 'string' && values.code.includes('#invite='))
      values.code = values.code.split('#invite=').pop()!
    // Lock synchronously and stay locked through the reload on success.
    pending.current = true
    report('')
    setBusy(true)
    try {
      await request(join ? 'auth/register' : 'auth/login', values)
      if (invite) history.replaceState(null, '', '/team')
      location.reload()
    } catch (e) {
      pending.current = false
      report(e instanceof Error ? e.message : '连接失败')
      setBusy(false)
    }
  }
  return (
    <main className="sign-page">
      <section>
        <Logo />
        {status ? (
          <>
            <h1>{heading}</h1>
            <form onSubmit={submit}>
              {first && (
                <label className="field">
                  首个项目名称（选填）
                  <input disabled={busy} name="project" maxLength={18} placeholder="可在登录后创建" />
                </label>
              )}
              {first && status.setupKey && (
                <label className="field">
                  初始化密钥
                  <input disabled={busy} type="password" autoComplete="off" name="key" required />
                </label>
              )}
              {join && !first && (
                <label className="field">
                  邀请码
                  <input
                    disabled={busy}
                    name="code"
                    required
                    autoComplete="off"
                    placeholder="邀请码或邀请链接"
                    defaultValue={invite || ''}
                  />
                </label>
              )}
              {join && (
                <label className="field">
                  姓名
                  <input
                    disabled={busy}
                    name="name"
                    required
                    maxLength={18}
                    autoComplete="name"
                    placeholder="团队中显示的姓名"
                  />
                </label>
              )}
              <label className="field">
                登录账号
                <input
                  disabled={busy}
                  autoComplete="username"
                  name="login"
                  required
                  maxLength={80}
                  placeholder="用户名或邮箱"
                />
              </label>
              <label className="field">
                密码
                <input
                  disabled={busy}
                  autoComplete={join ? 'new-password' : 'current-password'}
                  name="password"
                  type="password"
                  required
                  maxLength={128}
                  minLength={join ? 12 : 1}
                  placeholder={join ? '至少 12 个字符' : '输入密码'}
                />
              </label>
              {error && <p role="alert">{error}</p>}
              <button className="btn primary" aria-busy={busy} disabled={busy}>
                {busy ? '提交中…' : action}
                <ArrowRight size={16} />
              </button>
            </form>
            {!first && (
              <div className="sign-actions">
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    if (pending.current) return
                    mode(!register)
                    report('')
                  }}
                >
                  {register ? '已有账号，去登录' : '使用邀请码加入'}
                </button>
              </div>
            )}
          </>
        ) : error ? (
          <>
            <p role="alert">{error}</p>
            <button className="btn" onClick={() => location.reload()}>
              重新连接
            </button>
          </>
        ) : (
          <p>正在连接团队空间…</p>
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
