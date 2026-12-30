import { useId, useRef, useState } from 'react'
import {
  ArrowRightLeft, AtSign, Bold, Braces, CircleAlert, Code, Eye, FileText, Heading2, Italic, KeyRound, Link2,
  List, LockKeyhole, Mail, MailCheck,
  RotateCcw, Route, Server, UserRoundPlus, UsersRound, Mailbox, type LucideIcon,
} from 'lucide-react'
import {
  codes, contentLimit, defaultPolicies, isCodeScene, reminders, sampleMail, sceneNames,
  subjectLimit, templateError, triggers, variablesFor, type MailPolicies, type MailScene, type Template,
} from '../../../../shared/mail-policies.mjs'
import { mailFormats } from '../../../../shared/mail-content.mjs'
import { IconButton, SelectionGroup } from '../../ui/controls'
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

const formatNames = { text: '纯文本', markdown: 'Markdown', html: 'HTML' }
const tools = [
  { name: '二级标题', icon: Heading2, markdown: ['## ', ''], html: ['<h2>', '</h2>'] },
  { name: '加粗', icon: Bold, markdown: ['**', '**'], html: ['<strong>', '</strong>'] },
  { name: '斜体', icon: Italic, markdown: ['*', '*'], html: ['<em>', '</em>'] },
  { name: '无序列表', icon: List, markdown: ['- ', ''], html: ['<ul><li>', '</li></ul>'] },
  { name: '插入链接', icon: Link2, markdown: ['[', '](https://example.com)'], html: ['<a href="https://example.com">', '</a>'] },
  { name: '行内代码', icon: Code, markdown: ['`', '`'], html: ['<code>', '</code>'] },
] as const

// Isolate even the filtered mail from application styles and navigation.
function RichPreview({ html }: { html: string }) {
  const document = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>body{margin:0;color:#39475c;font:14px/1.7 "Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
    h1,h2,h3,h4,h5,h6{line-height:1.4;color:#192233}a{pointer-events:none}pre{white-space:pre-wrap}</style>
    </head><body><div inert>${html}</div></body></html>`
  return <iframe className="mail-rich-preview" title="邮件正文预览" sandbox="" referrerPolicy="no-referrer" srcDoc={document} />
}

export function SceneEditor({ scene, policies, locked, senderName, origin, from, change, routing, changeRouting }: EditorProps) {
  const bodyId = useId()
  const subject = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTextAreaElement>(null)
  const target = useRef<'subject' | 'body'>('body')
  const [limitError, setLimitError] = useState('')
  const [plain, setPlain] = useState(false)
  const item = policies[scene]
  const format = item.format ?? 'text'
  const rich = format !== 'text'
  const standard = defaultPolicies[scene]
  const policy = isCodeScene(scene) ? undefined : policies[scene]
  const custom = rich || item.subject !== standard.subject || item.body !== standard.body
  const error = templateError(scene, item)
  const preview = !error && sampleMail(scene, { policies, senderName, origin })
  const Icon = icons[scene]
  function update(fields: Partial<Template>) {
    setLimitError('')
    const next = { ...item, ...fields }
    if (next.format === 'text') delete next.format
    if (fields.format) setPlain(false)
    change({ ...policies, [scene]: next })
  }
  function insert(field: 'subject' | 'body', prefix: string, suffix?: string) {
    const input = field === 'subject' ? subject.current! : body.current!
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? start
    const selection = suffix === undefined ? '' : input.value.slice(start, end) || '文字'
    const token = prefix + selection + (suffix ?? '')
    const next = input.value.slice(0, start) + token + input.value.slice(end)
    if (next.length > input.maxLength) return setLimitError('插入后将超出字数上限')
    update({ [field]: next })
    input.focus()
    const caret = start + prefix.length
    requestAnimationFrame(() => input.setSelectionRange(caret, caret + selection.length))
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
    <div className="mail-compose" data-rich={rich}>
      <div>
        <div className="mail-heading">邮件模板
          <SelectionGroup className="mail-formats" aria-label="正文格式">
            {mailFormats.map(key => <button key={key} type="button" aria-pressed={key === format}
              onClick={() => update({ format: key })}>{formatNames[key]}</button>)}
          </SelectionGroup>
          <IconButton name="恢复默认模板" icon={RotateCcw} disabled={!custom || locked}
            onClick={() => update({ subject: standard.subject, body: standard.body, format: 'text' })} />
        </div>
        <label className="field">邮件主题
          <input ref={subject} maxLength={subjectLimit} value={item.subject} onFocus={() => target.current = 'subject'}
            onChange={e => update({ subject: e.target.value })} />
        </label>
        <div className="field mail-body-field">
          <div className="mail-body-label">
            <label htmlFor={bodyId}>{policy ? '邮件正文' : '邮件签名（选填）'}</label>
            {format !== 'text' && <div className="mail-format-tools" role="group" aria-label="正文排版">
              {tools.map(tool => <IconButton key={tool.name} name={tool.name} icon={tool.icon} disabled={locked}
                onMouseDown={e => e.preventDefault()} onClick={() => insert('body', tool[format][0], tool[format][1])} />)}
            </div>}
          </div>
          <textarea id={bodyId} ref={body} spellCheck={!rich} maxLength={contentLimit(scene, format)} rows={rich ? 6 : 4}
            placeholder={policy ? '输入邮件正文' : '附在安全提示下方'} value={item.body}
            onFocus={() => target.current = 'body'} onChange={e => update({ body: e.target.value })} />
        </div>
        <div className="mail-variables" aria-label="插入变量">
          <Braces size={15} aria-hidden="true" />
          {variablesFor(scene).map(name => <button key={name} type="button" aria-label={'插入' + name}
            onMouseDown={e => e.preventDefault()} onClick={() => insert(target.current, '{{' + name + '}}')}>{name}</button>)}
        </div>
        {(error || limitError) && <small className="mail-invalid" role="alert">{error || limitError}</small>}
      </div>
      <div className="mail-preview">
        <div className="mail-heading"><Eye size={16} />实时预览
          {rich ? <button className="link" type="button" aria-pressed={plain} onClick={() => setPlain(!plain)}>
            {plain ? <Code size={15} /> : <FileText size={15} />}{plain ? '富文本预览' : '纯文本副本'}
          </button> : <small>示例数据</small>}
        </div>
        <div className="mail-paper" aria-label="邮件预览" role="region">
          <div className="mail-sender">
            <span><Mail size={17} /></span>
            <div className="grow"><strong className="truncate">{senderName}</strong>
              <small className="truncate">{from || '未配置发件邮箱'}</small></div>
          </div>
          {preview ? <>
            <strong>{preview.subject}</strong>
            {!plain && 'html' in preview && preview.html !== undefined
              ? <RichPreview html={preview.html} /> : <div className="mail-copy">{preview.text}</div>}
          </> : <small>请先修正模板</small>}
        </div>
        {policy && <small>{policy.link && !origin ? '尚未配置根地址，邮件将不含链接。' : '仅发送给已验证邮箱并订阅此提醒的成员。'}</small>}
      </div>
    </div>
  </fieldset>
}
