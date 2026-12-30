import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check, CircleAlert, CircleCheck, Mailbox, RefreshCw, Send, Unlink } from 'lucide-react'
import { defaultPolicies, scenes, sceneNames, templateError, type MailPolicies } from '../../../../shared/mail-policies.mjs'
import { activeMembers, defaultRouting, primaryId, routeTarget, routingError, type MailRouting, type SmtpFields as Connection } from '../../../../shared/mail-routing.mjs'
import { apiFetch } from '../../core/api'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { Modal } from '../../ui/controls'
import { request } from '../accounts/session'
import { isScene, MailNavigation, SceneEditor, type Section } from './mail-scenes'
import { MailAccounts, MailRoutes, SmtpFields, TargetOptions } from './mail-accounts'

type Props = { actor: number; close: () => void }
export type MailProps = Props & { title: '系统邮箱' | '邮件提醒' }
type Server = Connection & {
  enabled: boolean; origin: string; hasPassword: boolean; revision: number; keyReady: boolean
  password?: string; policies?: MailPolicies; routing?: MailRouting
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
        if ('policies' in payload && !data.policies) throw Error('当前服务不支持邮件策略，请先升级服务端。')
        if ('routing' in payload && !data.routing) throw Error('当前服务不支持账号池，请先升级服务端。')
        if (!suffix) install(data)
        notify(action === 'test' && data.account ? success + (data.fallback ? ' · 已回退至 ' : ' · ') + data.account : success)
        done?.()
      } catch (e) {
        const message = e instanceof Error && e.name === 'Error' ? e.message : ''
        const secrets = ['password' in payload && payload.password, 'code' in payload && payload.code]
        if ('routing' in payload) secrets.push(...(payload.routing as MailRouting).accounts.map(a => a.password))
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
  const smtp = useRef<HTMLFormElement>(null)
  const [scene, select] = useState<Section>('smtp')
  const [target, setTarget] = useState('')
  const [to, setTo] = useState('')
  const locked = busy || !saved?.keyReady
  const policies = draft?.policies ?? defaultPolicies
  const routing = draft?.routing ?? defaultRouting
  const routeError = routingError(routing)
  const changedRouting = routing !== (saved?.routing ?? defaultRouting)
  const defaultTarget = routeTarget(routing)
  const channel = isScene(scene) ? routeTarget(routing, scene) : scene === 'smtp' ? primaryId :
    scene === 'accounts' && target && activeMembers(routing, target).length ? target : defaultTarget
  const candidates = activeMembers(routing, channel)
  const sender = (id: string) => id === primaryId ? draft : routing.accounts.find(account => account.id === id)
  const usable = candidates.find(id => sender(id)?.hasPassword || sender(id)?.password)
  const preview = sender(usable ?? candidates[0]) ?? draft
  const invalid = scenes.find(key => templateError(key, policies[key]))
  const changed = policies !== (saved?.policies ?? defaultPolicies)
  const templatesOnly = !saved?.host && changed && !!draft &&
    (Object.keys(draft) as (keyof Server)[]).every(key => key === 'policies' || (draft[key] ?? '') === (saved?.[key] ?? ''))
  function changePolicies(next: MailPolicies) {
    edit({ policies: JSON.stringify(next) === JSON.stringify(saved?.policies ?? defaultPolicies) ? saved?.policies : next })
  }
  function changeRouting(next: MailRouting) {
    edit({ routing: JSON.stringify(next) === JSON.stringify(saved?.routing ?? defaultRouting) ? saved?.routing : next })
  }
  function open(key: typeof scene) {
    select(key)
    clearFeedback()
  }
  function save(event: FormEvent) {
    event.preventDefault()
    if (locked || !draft || !modified) return
    if (invalid) return open(invalid)
    if (routeError) return open('routes')
    if (!templatesOnly && !smtp.current?.checkValidity()) {
      open('smtp')
      requestAnimationFrame(() => smtp.current?.reportValidity())
      return
    }
    const { enabled, host, port, secure, user, from, senderName, origin, revision, password } = draft
    const connection = { enabled, host: host.trim(), port, secure, user: user.trim(), from: from.trim(),
      senderName: senderName.trim(), origin: origin.trim(), password: password || undefined }
    void post('save', { revision, ...(!templatesOnly && connection), ...(changed && { policies }),
      ...(changedRouting && { routing }) }, '系统邮箱配置已保存')
  }
  function test(event: FormEvent) {
    event.preventDefault()
    if (locked || modified || !saved || !usable) return
    const selection = isScene(scene) ? { scene } : scene === 'accounts' || channel !== defaultTarget ? { target: channel } : {}
    void post('test', { to: to.trim(), revision: saved.revision, ...selection }, '测试邮件已发送')
  }
  const state = draft?.enabled !== saved?.enabled ? (draft?.enabled ? '待启用' : '待停用') :
    !saved?.host ? '未配置' : !saved.hasPassword ? '凭据失效' : saved.enabled ? '已启用' : '未启用'
  const tip = modified ? '有未保存的更改，请先保存再测试。' :
    !usable ? '当前通道没有可用账号，请检查发信配置。' :
    scene === 'routes' ? '试发使用系统默认通道。' : isScene(scene) ? '仅向测试地址发送示例邮件。' : '测试邮件不受系统开关限制。'
  return <Modal title={<span className="system-mail-title">
    <span className="mail-brand"><Mailbox size={21} /></span>系统邮箱
    {saved && <span aria-hidden="true" className="mail-state" data-live={state === '已启用'}>{state}</span>}
    {draft && <label className="mail-toggle">
      启用系统邮箱
      <input type="checkbox" role="switch" aria-label="启用工作区邮件提醒和验证码登录" disabled={locked}
        checked={draft.enabled} onChange={e => edit({ enabled: e.target.checked })} />
    </label>}
  </span>} close={dismiss} footer={<div className="mail-footer system-mail-footer">
    {feedback || (routeError ? <span role="alert" className="mail-invalid">{routeError}</span> : invalid ? <button className="link" onClick={() => open(invalid)}>
      <CircleAlert size={15} />{sceneNames[invalid]}模板有误
    </button> : saved?.keyReady && <small data-modified={modified}>{tip}</small>)}
    <div>
      <button className="btn" disabled={busy} onClick={dismiss}>{modified ? '取消' : '完成'}</button>
      <button className="btn primary" form={form} disabled={locked || !modified} aria-busy={pending === 'save'}>
        <Check size={16} />{pending === 'save' ? '保存中…' : '保存配置'}
      </button>
    </div>
  </div>}>
    {draft && <div className="system-mail">
      <MailNavigation scene={scene} policies={policies} open={open} busy={busy} />
      <div className="mail-main" key={scene}>
        <div className="mail-panel">
          {!draft.keyReady && <div role="alert" className="warning">请先在服务端配置 SIB_MAIL_KEY，当前仅可查看。</div>}
          {draft.keyReady && saved?.host && !draft.hasPassword && <div role="alert" className="warning">
            无法解密已保存的授权码。请恢复原邮箱密钥，或重新输入密码或授权码后保存。
          </div>}
          <form id={form} ref={smtp} onSubmit={save} noValidate autoComplete="off" hidden={scene !== 'smtp'}>
            <SmtpFields draft={draft} saved={saved} edit={edit} locked={locked}
              origin={{ value: draft.origin, change: value => edit({ origin: value }) }} />
          </form>
          {scene === 'accounts' && <MailAccounts routing={routing} saved={saved?.routing} primary={draft} modified={modified}
            editPrimary={() => open('smtp')} locked={locked} changeRouting={changeRouting} />}
          {scene === 'routes' && <MailRoutes routing={routing} locked={locked} changeRouting={changeRouting} />}
          {isScene(scene) && <SceneEditor scene={scene} policies={policies} locked={locked}
            senderName={preview?.senderName.trim() || 'SibTrack'} from={preview?.from.trim() || ''} origin={draft.origin.trim().replace(/\/$/, '')}
            change={changePolicies} routing={routing} changeRouting={changeRouting} />}
        </div>
        <form className="mail-test" onSubmit={test}>
          <div className="mail-inline">
            {scene === 'accounts' && <label className="field mail-test-channel">
              <select aria-label="测试通道" disabled={locked} value={channel}
                onChange={e => { setTarget(e.target.value); clearFeedback() }}>
                <TargetOptions routing={routing} />
              </select>
            </label>}
            <label className="field"><span>测试收件邮箱</span>
              <input type="email" required maxLength={254} disabled={locked} value={to}
                placeholder="name@example.com"
                onChange={e => { setTo(e.target.value); clearFeedback() }} />
            </label>
            <button className="btn" aria-busy={pending === 'test'} disabled={locked || modified || !usable || !to.trim()}>
              <Send size={15} />{pending === 'test' ? '发送中…' : '发送测试邮件'}
            </button>
          </div>
        </form>
      </div>
    </div>}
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
