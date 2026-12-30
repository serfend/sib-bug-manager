import { useRef, useState } from 'react'
import {
  ArrowRightLeft, AtSign, Braces, CircleAlert, Eye, KeyRound, LockKeyhole, Mail, MailCheck,
  RotateCcw, Route, Server, UserRoundPlus, UsersRound, Mailbox, type LucideIcon,
} from 'lucide-react'
import {
  bodyLimit, codes, defaultPolicies, isCodeScene, reminders, sampleMail, sceneNames, signatureLimit,
  subjectLimit, templateError, triggers, variablesFor, type MailPolicies, type MailScene, type Template,
} from '../../../../shared/mail-policies.mjs'
import { IconButton } from '../../ui/controls'
import type { MailRouting } from '../../../../shared/mail-routing.mjs'
import { RouteSelect } from './mail-accounts'

export type Section = MailScene | 'smtp' | 'accounts' | 'routes'
const serviceLabels = { smtp: '发信配置', accounts: '账号管理', routes: '发信路由' }
export function isScene(key: Section): key is MailScene {
  return Object.hasOwn(sceneNames, key)
}
const icons: Record<Section, LucideIcon> = {
  accounts: Mailbox, routes: Route,
  smtp: Server, assigned: UserRoundPlus, mentioned: AtSign, status: ArrowRightLeft, verify: MailCheck, login: KeyRound,
}
const recipients = {
  assigned: '新指派的负责人', mentioned: '评论中被提及的成员', status: '负责人、报告人和关注者',
  verify: '成员绑定或更换的收件邮箱', login: '已启用验证码登录的成员',
}

export function MailNavigation({ scene, policies, open, busy }: {
  scene: Section; policies: MailPolicies; open: (key: Section) => void; busy: boolean
}) {
  function row(key: Section) {
    const Icon = icons[key]
    const label = isScene(key) ? sceneNames[key] : serviceLabels[key]
    const invalid = isScene(key) && templateError(key, policies[key])
    return <button key={key} type="button" disabled={busy} aria-label={label} aria-current={scene === key ? 'page' : undefined}
      aria-description={invalid || (isScene(key) && !isCodeScene(key) ? (policies[key].enabled ? '策略已开启' : '策略已关闭') : undefined)}
      onClick={() => open(key)}>
      <Icon size={17} />{label}
      {invalid ? <CircleAlert className="mail-invalid" size={15} aria-label="模板有误" /> :
        isScene(key) && (isCodeScene(key) ? <LockKeyhole size={13} className="mail-fixed" aria-label="系统策略" /> :
          <span className="mail-dot" data-on={policies[key].enabled} title={policies[key].enabled ? '策略已开启' : '策略已关闭'} />)}
    </button>
  }
  return <nav className="mail-nav" aria-label="系统邮箱设置">
    <section><strong>邮件服务</strong>{row('smtp')}{row('accounts')}{row('routes')}</section>
    <section><strong>业务提醒</strong>{reminders.map(row)}</section>
    <section><strong>账号安全</strong>{codes.map(row)}</section>
  </nav>
}

type EditorProps = {
  scene: MailScene; policies: MailPolicies; locked: boolean; senderName: string; origin: string; from: string
  change: (policies: MailPolicies) => void
  routing: MailRouting; changeRouting: (next: MailRouting) => void
}

export function SceneEditor({ scene, policies, locked, senderName, origin, from, change, routing, changeRouting }: EditorProps) {
  const subject = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTextAreaElement>(null)
  const target = useRef<keyof Template>('body')
  const [limitError, setLimitError] = useState('')
  const item = policies[scene]
  const standard = defaultPolicies[scene]
  const policy = isCodeScene(scene) ? undefined : policies[scene]
  const custom = item.subject !== standard.subject || item.body !== standard.body
  const error = templateError(scene, item)
  const preview = !error && sampleMail(scene, { policies, senderName, origin })
  const Icon = icons[scene]
  function update(fields: Partial<Template>) {
    setLimitError('')
    change({ ...policies, [scene]: { ...item, ...fields } })
  }
  function insert(name: string) {
    const field = target.current
    const input = field === 'subject' ? subject.current! : body.current!
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? start
    const token = '{{' + name + '}}'
    const next = input.value.slice(0, start) + token + input.value.slice(end)
    if (next.length > input.maxLength) return setLimitError('插入后将超出字数上限')
    update({ [field]: next })
    input.focus()
    requestAnimationFrame(() => input.setSelectionRange(start + token.length, start + token.length))
  }
  return <fieldset className="mail-scene" disabled={locked}>
    <div className="mail-scene-head">
      <span className="mail-symbol" data-scene={scene}><Icon size={22} /></span>
      <div className="grow">
        <strong>{sceneNames[scene]}</strong>
        <small><UsersRound size={13} />{recipients[scene]}</small>
      </div>
      {policy ? <label className="mail-toggle">启用提醒
        <input type="checkbox" role="switch" aria-label={'启用' + sceneNames[scene] + '提醒'} checked={policy.enabled}
          onChange={e => change({ ...policies, [scene]: { ...policy, enabled: e.target.checked } })} />
      </label> : <small className="mail-protected"><LockKeyhole size={13} />系统策略</small>}
    </div>
    <div className="mail-rule">
      <label className="field">发信通道
        <RouteSelect scope={scene} routing={routing} changeRouting={changeRouting} locked={locked} compact />
      </label>
      {policy && !isCodeScene(scene) ? <>
      {scene === 'mentioned' ? <span>触发条件：{triggers.mentioned.all}</span> : <label className="field">触发条件
        <select value={policy.trigger}
          onChange={e => change({ ...policies, [scene]: { ...policy, trigger: e.target.value } })}>
          {Object.entries(triggers[scene]).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>}
      <label className="mail-check"><input type="checkbox" checked={policy.link}
        onChange={e => change({ ...policies, [scene]: { ...policy, link: e.target.checked } })} />
        附带缺陷链接
      </label>
      </> : <span className="mail-security-rule"><LockKeyhole size={15} />验证码和安全提示由系统生成。</span>}
    </div>
    <div className="mail-compose">
      <div>
        <div className="mail-heading">邮件模板
          <IconButton name="恢复默认模板" icon={RotateCcw} disabled={!custom || locked}
            onClick={() => update({ subject: standard.subject, body: standard.body })} />
        </div>
        <label className="field">邮件主题
          <input ref={subject} maxLength={subjectLimit} value={item.subject} onFocus={() => target.current = 'subject'}
            onChange={e => update({ subject: e.target.value })} />
        </label>
        <label className="field">{policy ? '邮件正文' : '邮件签名（选填）'}
          <textarea ref={body} maxLength={policy ? bodyLimit : signatureLimit} rows={4}
            placeholder={policy ? '输入邮件正文' : '附在安全提示下方'} value={item.body}
            onFocus={() => target.current = 'body'} onChange={e => update({ body: e.target.value })} />
        </label>
        <div className="mail-variables" aria-label="插入变量">
          <Braces size={15} aria-hidden="true" />
          {variablesFor(scene).map(name => <button key={name} type="button" aria-label={'插入' + name}
            onMouseDown={e => e.preventDefault()} onClick={() => insert(name)}>{name}</button>)}
        </div>
        {(error || limitError) && <small className="mail-invalid" role="alert">{error || limitError}</small>}
      </div>
      <div className="mail-preview">
        <div className="mail-heading"><Eye size={16} />实时预览<small>示例数据</small></div>
        <div className="mail-paper" aria-label="邮件预览" role="region">
          <div className="mail-sender">
            <span><Mail size={17} /></span>
            <div className="grow"><strong className="truncate">{senderName}</strong>
              <small className="truncate">{from || '未配置发件邮箱'}</small></div>
          </div>
          {preview ? <>
            <strong>{preview.subject}</strong>
            <div className="mail-copy">{preview.text}</div>
          </> : <small>请先修正模板</small>}
        </div>
        {policy && <small>{policy.link && !origin ? '尚未配置根地址，邮件将不含链接。' : '仅发送给已验证邮箱并订阅此提醒的成员。'}</small>}
      </div>
    </div>
  </fieldset>
}
