import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check, CircleAlert, CircleCheck, RefreshCw, Send, Unlink } from 'lucide-react'
import { apiFetch } from '../../core/api'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { Modal } from '../../ui/controls'
import { request } from '../accounts/session'

type Props = { actor: number; close: () => void }
export type MailProps = Props & { title: '系统邮箱' | '邮件提醒' }
type Server = {
  enabled: boolean; host: string; port: number; secure: boolean; user: string; from: string
  senderName: string; origin: string; hasPassword: boolean; revision: number; keyReady: boolean
  password?: string
}
type Preferences = {
  available: boolean; email: string; assigned: boolean; mentioned: boolean; status: boolean
  code?: string; emailLogin?: boolean; password?: string
}
type Action = 'save' | 'test' | 'code' | 'unbind'

// These private forms never enter workspace sync, browser storage or navigation history.
function useMailForm<T extends Server | Preferences>(path: string, { actor, close }: Props) {
  const [saved, setSaved] = useState<T>()
  const [draft, setDraft] = useState<T>()
  const [attempt, retry] = useState(0)
  const [error, report] = useState('')
  const [notice, notify] = useState('')
  const [busy, run] = useSubmission()
  const [action, setAction] = useState<Action>()
  const modified = !!draft && (Object.keys(draft) as (keyof T)[]).some(key => (draft[key] ?? '') !== (saved?.[key] ?? ''))
  const guard = { busy, modified }
  usePageGuard(busy || modified ? guard : undefined)

  function install(data: T) {
    setSaved(data)
    setDraft(data)
  }
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    report('')
    apiFetch(path, {
      headers: { 'X-Sib-Actor': String(actor) }, cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    })
      .then(async response => {
        if (response.status === 404) throw Error('当前服务尚不支持邮件提醒，请先升级服务端。')
        const data = await response.json()
        if (!response.ok) throw Error(data.message || '暂时无法读取邮箱设置')
        return data
      })
      .then(data => { if (!signal.aborted) install(data) })
      .catch(e => {
        if (!signal.aborted) report(e instanceof Error && e.name === 'Error' ? e.message : '暂时无法读取邮箱设置')
      })
    return () => controller.abort()
  }, [path, actor, attempt])

  function clearFeedback() {
    report('')
    notify('')
  }
  function edit(fields: Partial<T>) {
    setDraft(current => current && { ...current, ...fields })
    clearFeedback()
  }
  function post(action: Action, payload: object, success: string, done?: () => void) {
    return run(async () => {
      setAction(action)
      clearFeedback()
      try {
        const suffix = action === 'code' || action === 'test' ? '/' + action : ''
        const data = await request(path + suffix, { actor, ...payload }, AbortSignal.timeout(45000))
        if (!suffix) install(data)
        notify(success)
        done?.()
      } catch (e) {
        const message = e instanceof Error && e.name === 'Error' ? e.message : ''
        const secrets = ['password' in payload && payload.password, 'code' in payload && payload.code]
        report(message && !secrets.some(secret => typeof secret === 'string' && secret && message.includes(secret))
          ? message : '未收到服务端确认，请稍后重试')
      }
    })
  }
  function reload() {
    if (!canDiscard(guard)) return
    setSaved(undefined)
    setDraft(undefined)
    notify('')
    retry(n => n + 1)
  }
  const feedback = error ? <div className="mail-feedback error" role="alert">
    <CircleAlert size={16} /><span>{error}</span>
    <button className="link" onClick={reload}><RefreshCw size={14} />重新加载</button>
  </div> : notice ? <div className="mail-feedback" role="status">
    <CircleCheck size={16} /><span>{notice}</span>
  </div> : !saved && <small role="status">正在读取邮箱设置…</small>
  return { saved, draft, edit, modified, busy, pending: busy ? action : undefined, post, feedback, clearFeedback,
    dismiss: () => { if (canDiscard(guard)) close() } }
}

export default function MailSettings({ title, ...props }: MailProps) {
  return title === '系统邮箱' ? <SystemMail {...props} /> : <MailPreferences {...props} />
}

function SystemMail(props: Props) {
  const { saved, draft, edit, modified, busy, pending, post, feedback, clearFeedback, dismiss } =
    useMailForm<Server>('admin/mail', props)
  const form = useId()
  const [to, setTo] = useState('')
  const locked = busy || !saved?.keyReady
  const credentialsChanged = saved && draft && (saved.host !== draft.host.trim().toLowerCase() || saved.port !== draft.port ||
    saved.user !== draft.user.trim() || saved.secure !== draft.secure)
  const needsPassword = !saved?.hasPassword || credentialsChanged
  function save(event: FormEvent) {
    event.preventDefault()
    if (locked || !draft || !modified) return
    const { enabled, host, port, secure, user, from, senderName, origin, revision, password } = draft
    void post('save', { enabled, host: host.trim(), port, secure, user: user.trim(), from: from.trim(),
      senderName: senderName.trim(), origin: origin.trim(), revision, password: password || undefined }, '系统邮箱配置已保存')
  }
  function test(event: FormEvent) {
    event.preventDefault()
    if (locked || modified || !saved?.hasPassword) return
    void post('test', { to: to.trim(), revision: saved.revision }, '测试邮件已发送')
  }
  return <Modal title="系统邮箱" close={dismiss} footer={<div className="mail-footer">
    {feedback}
    <div>
      <button className="btn" disabled={busy} onClick={dismiss}>{modified ? '取消' : '完成'}</button>
      <button className="btn primary" form={form} disabled={locked || !modified} aria-busy={pending === 'save'}>
        <Check size={16} />{pending === 'save' ? '保存中…' : '保存配置'}
      </button>
    </div>
  </div>}>
    {draft && <>
      {!draft.keyReady && <div role="alert" className="warning">请先在服务端配置 SIB_MAIL_KEY，当前仅可查看。</div>}
      {draft.keyReady && draft.revision > 0 && !draft.hasPassword && <div role="alert" className="warning">
        无法解密已保存的授权码。请恢复原邮箱密钥，或重新输入密码或授权码后保存。
      </div>}
      <form id={form} onSubmit={save} autoComplete="off">
        <fieldset className="mail-grid" disabled={locked}>
          <label className="mail-check mail-wide">
            <input type="checkbox" checked={draft.enabled} onChange={e => edit({ enabled: e.target.checked })} />
            启用工作区邮件提醒和验证码登录
          </label>
          <label className="field">SMTP 服务器
            <input required maxLength={253} placeholder="smtp.example.com" spellCheck={false} value={draft.host}
              onChange={e => edit({ host: e.target.value })} />
          </label>
          <div className="mail-security">
            <label className="field">端口
              <input type="number" required min={1} max={65535} value={draft.port || ''}
                onChange={e => edit({ port: Number(e.target.value) })} />
            </label>
            <label className="field">加密方式
              <select value={draft.secure ? 'tls' : 'starttls'} onChange={e => {
                const secure = e.target.value === 'tls'
                const standard = draft.port === (draft.secure ? 465 : 587)
                edit({ secure, port: standard ? (secure ? 465 : 587) : draft.port })
              }}>
                <option value="tls">TLS</option>
                <option value="starttls">STARTTLS</option>
              </select>
            </label>
          </div>
          <label className="field">SMTP 账号
            <input name="smtp-user" autoComplete="username" required maxLength={254} spellCheck={false} value={draft.user}
              onChange={e => edit({ user: e.target.value })} />
          </label>
          <label className="field">密码或授权码
            <input type="password" autoComplete="new-password" required={needsPassword} maxLength={1024}
              placeholder={needsPassword ? (saved?.hasPassword ? '连接信息已变更，请重新输入' : '输入密码或授权码') : '已设置，留空保留'}
              value={draft.password ?? ''} onChange={e => edit({ password: e.target.value })} />
          </label>
          <label className="field">发件邮箱
            <input type="email" required maxLength={254} placeholder="alerts@example.com" value={draft.from}
              onChange={e => edit({ from: e.target.value })} />
          </label>
          <label className="field">发件人名称
            <input maxLength={64} placeholder="SibTrack" value={draft.senderName}
              onChange={e => edit({ senderName: e.target.value })} />
          </label>
          <label className="field mail-wide">缺陷链接根地址（选填）
            <input type="url" maxLength={512} placeholder="https://bugs.example.com" value={draft.origin}
              onChange={e => edit({ origin: e.target.value })} />
          </label>
        </fieldset>
      </form>
      <form className="mail-test" onSubmit={test}>
        <div className="mail-inline">
          <label className="field">测试收件邮箱
            <input type="email" required maxLength={254} disabled={locked} value={to}
              onChange={e => { setTo(e.target.value); clearFeedback() }} />
          </label>
          <button className="btn" aria-busy={pending === 'test'} disabled={locked || modified || !saved?.hasPassword || !to.trim()}>
            <Send size={15} />{pending === 'test' ? '发送中…' : '发送测试邮件'}
          </button>
        </div>
        {draft.keyReady && (modified || !saved?.hasPassword) && <small>保存配置后即可测试，无需启用邮件提醒。</small>}
      </form>
    </>}
  </Modal>
}

function MailPreferences(props: Props) {
  const { saved, draft, edit, modified, busy, pending, post, feedback, dismiss } = useMailForm<Preferences>('mail', props)
  const form = useId()
  const input = useRef<HTMLInputElement>(null)
  const [cooldown, count] = useState(0)
  const email = draft?.email.trim().replace(/@.*$/, domain => domain.toLowerCase()) ?? ''
  const verify = !!email && email !== saved?.email
  const confirmLogin = draft?.emailLogin && (verify || !saved?.emailLogin)
  const locked = busy || (!saved?.available && !saved?.email)
  useEffect(() => {
    if (!cooldown) return
    const timer = window.setTimeout(() => count(cooldown - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])
  function sendCode() {
    if (!verify || !saved?.available || cooldown || !input.current?.reportValidity()) return
    void post('code', { email }, '验证码已发送，10 分钟内有效', () => count(60))
  }
  function save(event: FormEvent) {
    event.preventDefault()
    if (locked || !draft || !modified || !email) return
    const { assigned, mentioned, status, code } = draft
    void post('save', { email, assigned, mentioned, status, code: verify ? code : undefined,
      emailLogin: draft.emailLogin, password: confirmLogin ? draft.password : undefined }, '邮件提醒设置已保存')
  }
  function unbind() {
    if (!saved?.email || !window.confirm(saved.emailLogin
      ? '解绑后将关闭验证码登录和邮件提醒，请使用密码登录。确定解绑吗？'
      : '解除绑定后将不再接收邮件提醒，确定解绑吗？')) return
    const { assigned, mentioned, status } = saved
    void post('unbind', { email: '', assigned, mentioned, status }, '已解除邮箱绑定')
  }
  return <Modal title="邮件提醒" small close={dismiss} footer={<div className="mail-footer">
    {feedback}
    <div>
      {saved?.email && <button className="link" onClick={unbind} disabled={busy}><Unlink size={14} />解除绑定</button>}
      <span className="grow" />
      <button className="btn" disabled={busy} onClick={dismiss}>{modified ? '取消' : '完成'}</button>
      <button className="btn primary" form={form} disabled={locked || !modified || !email} aria-busy={pending === 'save'}>
        <Check size={16} />{pending === 'save' ? '保存中…' : '保存设置'}
      </button>
    </div>
  </div>}>
    {draft && <form id={form} onSubmit={save}>
      {!draft.available && <div role="status" className="warning">系统邮箱未启用，暂时无法使用验证码或接收提醒。</div>}
      <label className="field">收件邮箱
        <input ref={input} type="email" required maxLength={254} disabled={busy || !draft.available} value={draft.email}
          placeholder="name@example.com" onChange={e => edit({ email: e.target.value, code: '', password: '' })} />
      </label>
      {draft.available && (verify || !saved?.email) && <div className="mail-inline">
        <label className="field">邮箱验证码
          <input inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6}
            disabled={busy || !verify} placeholder="6 位数字" value={draft.code ?? ''}
            onChange={e => edit({ code: e.target.value })} />
        </label>
        <button type="button" className="btn" onClick={sendCode} disabled={busy || !verify || !!cooldown}>
          {pending === 'code' ? '发送中…' : cooldown ? cooldown + ' 秒后重发' : '发送验证码'}
        </button>
      </div>}
      <fieldset className="mail-events mail-login" disabled={busy || (!draft.available && !saved?.emailLogin)}>
        <legend>账号安全</legend>
        <label className="mail-check"><input type="checkbox" checked={!!draft.emailLogin}
          onChange={e => edit({ emailLogin: e.target.checked || (saved?.emailLogin ? false : undefined), password: '' })} />
          启用验证码登录</label>
        <small>开启后，能接收邮件的人即可登录本账号。请勿使用共享邮箱。</small>
        {confirmLogin && <label className="field">当前密码
          <input type="password" required maxLength={128} autoComplete="current-password"
            placeholder="确认你的账号密码" value={draft.password ?? ''}
            onChange={e => edit({ password: e.target.value })} />
        </label>}
      </fieldset>
      <fieldset className="mail-events" disabled={locked}>
        <legend>提醒范围</legend>
        <label className="mail-check"><input type="checkbox" checked={draft.assigned}
          onChange={e => edit({ assigned: e.target.checked })} />缺陷分派给我</label>
        <label className="mail-check"><input type="checkbox" checked={draft.mentioned}
          onChange={e => edit({ mentioned: e.target.checked })} />评论中有人 @我</label>
        <label className="mail-check"><input type="checkbox" checked={draft.status}
          onChange={e => edit({ status: e.target.checked })} />我负责、报告或关注的缺陷状态变更</label>
        <small>自己的操作不会触发邮件提醒。</small>
      </fieldset>
    </form>}
  </Modal>
}
