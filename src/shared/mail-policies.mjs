// @ts-check
import { loginCodeMinutes } from './mail-address.mjs'
import { issueKey } from './workspace.mjs'
import { issueLinkHtml, mailContent, mailFormats, plainHtml } from './mail-content.mjs'

/** @import { MailFormat } from './mail-content.mjs' */

export const bindingCodeMinutes = 10
export const subjectLimit = 120
export const bodyLimit = 2000
export const signatureLimit = 160

/** @typedef {'assigned' | 'mentioned' | 'status'} ReminderScene */
/** @typedef {'verify' | 'login'} CodeScene */
/** @typedef {ReminderScene | CodeScene} MailScene */
/** @typedef {{subject: string, body: string, format?: MailFormat}} Template */
/** @typedef {Template & { enabled: boolean, trigger: string, link: boolean }} ReminderPolicy */
/** @typedef {Record<ReminderScene, ReminderPolicy> & Record<CodeScene, Template>} MailPolicies */
/** @typedef {{senderName: string, origin: string, policies?: MailPolicies}} MailContext */

export const reminders = /** @type {const} */ (['assigned', 'mentioned', 'status'])
export const codes = /** @type {const} */ (['verify', 'login'])
export const scenes = [...reminders, ...codes]
export const sceneNames = {
  assigned: '缺陷指派', mentioned: '评论提及', status: '状态变更', verify: '邮箱验证', login: '登录验证码',
}
/** @type {Record<ReminderScene, Record<string, string>>} */
export const triggers = {
  assigned: { all: '新建与变更负责人时', create: '仅新建缺陷时', change: '仅变更负责人时' },
  mentioned: { all: '评论中被 @ 提及时' },
  status: { all: '每次状态变更', accept: '仅进入验收完成状态', reopen: '仅验收后重新打开' },
}

/** @param {string} summary @returns {ReminderPolicy} */
function reminder(summary) {
  const body = '{{缺陷编号}} ' + summary
  return { enabled: true, trigger: 'all', link: true, subject: 'SibTrack · ' + body, body }
}

/** @type {MailPolicies} */
export const defaultPolicies = {
  assigned: reminder('已指派给你'),
  mentioned: reminder('评论中提到了你'),
  status: reminder('状态：{{原状态}} → {{新状态}}'),
  verify: { subject: 'SibTrack 收件邮箱验证', body: '' },
  login: { subject: 'SibTrack 登录验证码', body: '' },
}

/** @param {MailScene} scene @returns {scene is CodeScene} */
export function isCodeScene(scene) {
  return scene === 'verify' || scene === 'login'
}

/** @param {MailScene} scene */
export function variablesFor(scene) {
  if (isCodeScene(scene)) return ['发件人']
  return scene === 'status' ? ['缺陷编号', '原状态', '新状态', '发件人'] : ['缺陷编号', '发件人']
}

const variable = /\{\{([^{}]+)\}\}/g

/** @param {MailScene} scene @param {MailFormat} [format] */
export function contentLimit(scene, format = 'text') {
  if (isCodeScene(scene)) return format === 'text' ? signatureLimit : 800
  return format === 'text' ? bodyLimit : 6000
}

/** @param {MailScene} scene @param {Template} template */
export function templateError(scene, { subject, body, format = 'text' }) {
  if (!mailFormats.includes(format)) return '不支持的邮件格式'
  if (typeof subject !== 'string' || !subject.trim() || subject.length > subjectLimit ||
    /[\x00-\x1f\x7f\u2028\u2029]/.test(subject)) return '请填写有效的单行邮件主题'
  const code = isCodeScene(scene)
  if (typeof body !== 'string' || body.length > contentLimit(scene, format) ||
    /[\x00-\x08\x0b-\x1f\x7f]/.test(body) || (!code && !body.trim())) return code ? '邮件签名格式不正确' : '请填写有效的邮件正文'
  const allowed = variablesFor(scene)
  for (const field of [subject, body]) {
    const plain = field.replace(variable, (token, name) => allowed.includes(name) ? '' : token)
    if (/\{\{|\}\}/.test(plain) || (format === 'text' && /[{}]/.test(plain))) return '含有未知或不完整的模板变量'
  }
  if (format !== 'text' && body.trim()) {
    try {
      if (!mailContent(body.trim(), format).text) return '过滤后没有可显示的内容'
    } catch {
      return '模板无法解析，请检查格式和嵌套层级'
    }
  }
  return ''
}

/** @param {unknown} value @returns {value is MailPolicies} */
export function validPolicies(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== scenes.length) return false
  const policies = /** @type {MailPolicies} */ (value)
  return scenes.every(scene => {
    const item = policies[scene]
    if (!item || typeof item !== 'object' || Array.isArray(item) || templateError(scene, item)) return false
    const templateKeys = Object.hasOwn(item, 'format') ? 3 : 2
    if (isCodeScene(scene)) return Object.keys(item).length === templateKeys
    const { enabled, trigger, link } = policies[scene]
    return Object.keys(item).length === templateKeys + 3 && typeof enabled === 'boolean' && typeof link === 'boolean' &&
      typeof trigger === 'string' && Object.hasOwn(triggers[scene], trigger)
  })
}

/** @param {Template} template @param {Record<string, string>} values */
function render({ subject, body, format = 'text' }, values) {
  /** @param {string} field */
  const fill = field => field.replace(variable, (token, key) => Object.hasOwn(values, key) ? values[key] : token)
  return { subject: fill(subject.trim()), ...mailContent(body.trim(), format, fill) }
}

// The code is never a template variable. Its purpose, expiry and warning are immutable.
/** @param {CodeScene} scene @param {string} code @param {MailContext} config */
export function codeMail(scene, code, { policies = defaultPolicies, senderName }) {
  const { subject, text, html } = render(policies[scene], { 发件人: senderName })
  const fixed = scene === 'login'
    ? `你的 SibTrack 登录验证码是 ${code}，${loginCodeMinutes} 分钟内有效，仅可使用一次。请勿向任何人透露。若非本人操作，请忽略此邮件。`
    : `你的邮箱验证码是 ${code}，${bindingCodeMinutes} 分钟内有效。请勿转发。若非本人操作，请忽略此邮件。`
  return { subject, text: fixed + (text ? '\n\n' + text : ''),
    ...(html !== undefined && { html: plainHtml(fixed) + '<div style="margin-top:16px">' + html + '</div>' }) }
}

/**
 * @param {ReminderScene[]} active
 * @param {MailContext} config
 * @param {{ id: number, from?: string, to?: string }} issue
 */
export function reminderMail(active, { policies = defaultPolicies, origin, senderName }, { id, from = '', to = '' }) {
  const key = issueKey(id)
  const values = { 缺陷编号: key, 原状态: from, 新状态: to, 发件人: senderName }
  const messages = active.map(scene => render(policies[scene], values))
  // Keep the original compact summary for simultaneous default reminders.
  const rich = messages.some(message => message.html !== undefined)
  const compact = !rich && active.length > 1 && active.every(scene => policies[scene].subject === defaultPolicies[scene].subject &&
    policies[scene].body === defaultPolicies[scene].body)
  const body = compact ? messages.map(({ text }, index) => index ? text.slice(key.length + 1) : text).join('，')
    : messages.map(item => item.text).join('\n\n')
  const subject = compact ? 'SibTrack · ' + body : messages.map(item => item.subject).join(' / ')
  const url = origin && active.some(scene => policies[scene].link) ? origin + '/team#' + id : ''
  const text = body + (url ? '\n\n查看缺陷：' + url : '')
  if (!rich) return { subject, text }
  const html = messages.map(item => item.html ?? plainHtml(item.text)).join('<hr>') + issueLinkHtml(url)
  return { subject, text, html }
}

/** @param {MailScene} scene @param {MailContext} config */
export function sampleMail(scene, config) {
  if (isCodeScene(scene)) return codeMail(scene, '000000', config)
  const trigger = config.policies?.status.trigger
  const example = trigger === 'accept' ? ['待验证', '已关闭'] : trigger === 'reopen' ? ['已关闭', '待处理'] : ['待处理', '处理中']
  return reminderMail([scene], config, { id: 42, from: example[0], to: example[1] })
}
