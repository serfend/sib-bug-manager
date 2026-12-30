import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, CircleAlert, LoaderCircle, MailCheck, Send } from 'lucide-react'
import { isMailAddress, loginCodeMinutes, loginResendSeconds } from '../../../../shared/mail-address.mjs'
import { request } from './session'

type Props = {
  available: boolean; email: string; setEmail: (email: string) => void; sent: Map<string, number>
  sending: boolean; setSending: (sending: boolean) => void; busy: boolean; progress: string
  error: string; report: (error: string) => void; authenticate: (data: { email: string; code: string }) => void
}

export function EmailLoginForm({ available, email, setEmail, sent, sending, setSending, busy, progress,
  error, report, authenticate }: Props) {
  const address = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [selection, select] = useState([0, 0])
  const [now, setNow] = useState(Date.now)
  const key = email.trim().toLowerCase()
  const sentAt = sent.get(key)
  const age = sentAt ? Math.floor((now - sentAt) / 1000) : 0
  const seconds = sentAt ? Math.max(0, loginResendSeconds - age) : 0
  const expired = age >= loginCodeMinutes * 60
  const valid = isMailAddress(key)
  const locked = busy || sending || !available

  useEffect(() => {
    if (!sentAt || expired) return
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [sentAt, expired])
  useEffect(() => {
    if (locked) return
    if (error && valid && code.length === 6) input.current?.select()
    else if (matchMedia('(pointer: fine)').matches && !code) {
      if (sentAt && !expired) input.current?.focus()
      else address.current?.focus()
    }
  }, [locked, error])

  async function send() {
    if (locked || seconds) return
    if (!valid) {
      report('请输入有效的邮箱地址')
      address.current?.focus()
      return
    }
    report('')
    setSending(true)
    try {
      await request('auth/login-code', { email: key }, AbortSignal.timeout(15000))
      const time = Date.now()
      setNow(time)
      sent.set(key, time)
      setCode('')
      select([0, 0])
      requestAnimationFrame(() => input.current?.focus())
    } catch (e) {
      report(e instanceof Error && e.name === 'Error' ? e.message : '未收到发送确认，请检查网络后重试')
    } finally {
      setSending(false)
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (locked) return
    if (!valid || (!code && !seconds)) return void send()
    if (code.length !== 6) {
      report('请输入 6 位数字验证码')
      input.current?.focus()
      return
    }
    void authenticate({ email: key, code })
  }
  function update(digits: string) {
    report('')
    setCode(digits.replace(/\D/g, '').slice(0, 6))
  }
  return <form className="sign-email" onSubmit={submit} noValidate>
    <label className="field">邮箱地址
      <input ref={address} type="email" name="email" required autoComplete="email" autoCapitalize="none"
        spellCheck={false} maxLength={254} disabled={locked} placeholder="输入已绑定的邮箱" value={email}
        aria-invalid={!!error && !valid} aria-describedby="code-feedback"
        onKeyDown={e => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (seconds) input.current?.focus()
          else void send()
        }}
        onChange={e => {
          setEmail(e.target.value)
          update('')
          select([0, 0])
          setNow(Date.now())
        }} />
    </label>
    <div className="sign-code-row">
      <label htmlFor="sign-code">邮箱验证码</label>
      <button type="button" disabled={locked || !!seconds} aria-busy={sending} onClick={send}>
        {sending ? <><LoaderCircle size={14} className="sign-spinner" />发送中…</> :
          seconds ? seconds + ' 秒后重发' : <><Send size={14} />{sentAt ? '重新发送' : '发送验证码'}</>}
      </button>
    </div>
    {/* One native field keeps paste, screen readers and OS code autofill working across all six slots. */}
    <div className="sign-digits">
      <input ref={input} name="code" id="sign-code" type="text" required autoComplete="one-time-code"
        inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} disabled={locked}
        aria-describedby="code-feedback" aria-invalid={!!error && valid && !!code}
        onSelect={e => select([e.currentTarget.selectionStart ?? 0, e.currentTarget.selectionEnd ?? 0])}
        onClick={e => {
          const box = e.currentTarget.getBoundingClientRect()
          const index = Math.min(code.length, Math.floor(6 * (e.clientX - box.left) / box.width))
          if (index >= 0) e.currentTarget.setSelectionRange(index, index + 1)
        }}
        onPaste={e => {
          const digits = e.clipboardData.getData('text').replace(/\D/g, '')
          if (digits.length === 6) {
            e.preventDefault()
            update(digits)
            requestAnimationFrame(() => input.current?.setSelectionRange(6, 6))
          }
        }}
        onChange={e => update(e.target.value)} />
      {Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden="true"
        className={i >= Math.min(selection[0], 5) && i < Math.max(selection[0] + 1, selection[1]) ? 'active' : ''}>
        {code[i]}
      </span>)}
    </div>
    <div id="code-feedback" className="sign-feedback">
      {error ? <p role="alert"><CircleAlert size={15} />{error}</p> :
        !available ? <p role="status">系统邮箱未启用，请使用密码登录。</p> :
        expired ? <p role="status">验证码已过期，请重新发送。</p> :
        sentAt ? <p role="status" className="sign-sent"><MailCheck size={15} />
          请查收登录邮件，验证码 {loginCodeMinutes} 分钟内有效。</p> :
          <p>请先在「邮件提醒」中开启验证码登录。</p>}
    </div>
    <button type="submit" className="btn primary" disabled={locked || !valid || code.length !== 6}
      aria-busy={busy} aria-live="polite">
      {busy ? progress : '登录'}
      {busy ? <LoaderCircle className="sign-spinner" size={16} /> : <ArrowRight size={16} />}
    </button>
  </form>
}
