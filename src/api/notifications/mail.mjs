// @ts-check
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import nodemailer from 'nodemailer'
import { httpOrigin } from '../../shared/http.mjs'
import { hostname, isMailAddress } from '../../shared/mail-address.mjs'
import { defaultPolicies, sampleMail, scenes, validPolicies } from '../../shared/mail-policies.mjs'
import { plainHtml } from '../../shared/mail-content.mjs'
import { activeMembers, defaultRouting, primaryId, routeName, routeTarget, routingError } from '../../shared/mail-routing.mjs'
import { check } from '../workspace/workspace-rules.mjs'

export { isMailAddress }

/** @import { MailScene, MailContext } from '../../shared/mail-policies.mjs' */
/** @import { SmtpFields, NamedAccount, MailRouting } from '../../shared/mail-routing.mjs' */
/** @param {{enabled: boolean, keyReady: boolean, hasPassword: boolean, routing?:MailRouting}} config @param {MailScene} [scene] */
export function mailAvailable(config, scene = 'login') {
  const routing = config.routing ?? defaultRouting
  return config.enabled && config.keyReady && activeMembers(routing, routeTarget(routing, scene)).some(id =>
    id === primaryId ? config.hasPassword : routing.accounts.find(account => account.id === id)?.hasPassword)
}

/**
 * @typedef {SmtpFields & {enabled: boolean, origin: string, revision: number,
 *   policies?: import('../../shared/mail-policies.mjs').MailPolicies }} Settings
 * @typedef {SmtpFields & {credential:string}} Sealed
 * @typedef {MailRouting<NamedAccount & {credential:string}>} StoredRouting
 * @typedef {Settings & { credential: string, routing?: StoredRouting }} Stored
 * @typedef {{ to: string, subject: string, text: string, html?: string }} Message
 * @typedef {Message | {to:string, scene:MailScene, render(context:MailContext):Omit<Message,'to'>}} Outgoing
 * @typedef {{ config(): Stored | undefined | Promise<Stored | undefined>,
 *   saveConfig(session: string, revision: number, next: Stored): void | Promise<unknown> }} Storage
 */
/** @type {Stored} */
const defaults = {
  enabled: false, host: '', port: 465, secure: true, user: '', from: '',
  senderName: 'SibTrack', origin: '', revision: 0, credential: '',
}

/** @param {string} value @param {number} limit */
function clean(value, limit) {
  check(typeof value === 'string' && value.length <= limit && !/[\x00-\x1f\x7f]/.test(value), '邮箱配置格式不正确')
  return value.trim()
}

/** @param {string} value */
function onlineOrigin(value) {
  if (!value) return ''
  try {
    if (/^https?:\/\/[^/\\\s?#@]+\/?$/i.test(value)) return httpOrigin(value)
  } catch {}
  throw Object.assign(Error('系统地址须为 HTTP(S) 根地址，不含账号、路径或查询参数'), { status: 400 })
}

/** @param {SmtpFields} config */
function smtpFields({ host, port, secure, user, from, senderName }) {
  return { host, port, secure, user, from, senderName }
}

// Bind the saved credential to its SMTP destination, including the TLS mode.
/** @param {SmtpFields} config */
function endpoint({ host, port, secure, user }) {
  return JSON.stringify([host, port, secure, user])
}

/** @param {Buffer} key @param {SmtpFields} config @param {string} password */
function seal(key, config, password) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(endpoint(config)))
  const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64')
}

/** @param {Buffer} key @param {Sealed} config */
function unseal(key, config) {
  try {
    const data = Buffer.from(config.credential, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    decipher.setAAD(Buffer.from(endpoint(config)))
    decipher.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    throw Object.assign(Error('无法解密邮箱授权码，请重新填写并保存'), { status: 409 })
  }
}

/** @param {SmtpFields & {password?: string}} input @param {Sealed | undefined} previous @param {Buffer} key */
function prepare(input, previous, key) {
  const { secure, port, password = '' } = input
  const host = clean(input.host, 253).toLowerCase()
  const from = clean(input.from, 254)
  const user = clean(input.user, 254)
  const senderName = clean(input.senderName ?? '', 64) || defaults.senderName
  check(typeof secure === 'boolean')
  check(hostname(host) || (isIP(host) && !host.includes('%')), '请填写 SMTP 主机名或 IP 地址')
  check(Number.isInteger(port) && port >= 1 && port <= 65535, 'SMTP 端口应为 1 到 65535')
  check(user, '请填写 SMTP 账号')
  check(isMailAddress(from), '请填写有效的发件邮箱')
  const next = { host, port, secure, user, from, senderName }
  if (password === '') {
    check(previous?.credential && endpoint(previous) === endpoint(next), '请填写 SMTP 密码或授权码')
    unseal(key, previous)
    return { ...next, credential: previous.credential }
  }
  check(clean(password, 1024), '请填写 SMTP 密码或授权码')
  return { ...next, credential: seal(key, next, password) }
}

/** @param {MailRouting} input @param {StoredRouting | undefined} previous @param {Buffer} key @returns {StoredRouting} */
function prepareRouting(input, previous, key) {
  const problem = routingError(input)
  check(!problem, problem)
  return {
    primaryEnabled: input.primaryEnabled,
    routes: { ...input.routes },
    pools: input.pools.map(({ id, name, members }) => ({ id, name, members })),
    accounts: input.accounts.map(account => {
      const { id, name, enabled } = account
      const saved = previous?.accounts.find(item => item.id === id)
      return { id, name, enabled, ...prepare(account, saved, key) }
    }),
  }
}

// A dropped connection or socket timeout after DATA can mean success. Only
// advance for known pre-delivery failures or an explicit temporary refusal.
/** @param {{code?:string, originalCode?:string, timeoutType?:string, responseCode?:number, command?:string}} error */
function canFallback({ code, originalCode, timeoutType, responseCode, command }) {
  return ['EAUTH', 'EDNS', 'ETLS', 'ECONNREFUSED', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH'].includes(originalCode ?? code ?? '') ||
    (code === 'ETIMEDOUT' && ['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT'].includes(timeoutType ?? '')) ||
    (responseCode !== undefined && responseCode >= 400 && responseCode < 500) ||
    (command === 'MAIL FROM' && !!responseCode && responseCode >= 500)
}

/** @param {Settings & {password: string}} config @param {Message} message */
async function smtp(config, { to, subject, text, html }) {
  const { host, port, secure, user, password, from, senderName } = config
  const transport = nodemailer.createTransport({
    host, port, secure, requireTLS: !secure, tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user, pass: password }, forceAuth: true,
    disableFileAccess: true, disableUrlAccess: true,
    connectionTimeout: 8000, greetingTimeout: 5000, socketTimeout: 10000,
  })
  try {
    await transport.sendMail({
      from: { name: senderName, address: from }, to: { name: '', address: to }, subject, text, html,
      signal: AbortSignal.timeout(15000),
    })
  } finally {
    transport.close()
  }
}

/** @param {{ storage: Storage, key?: Buffer, send?: typeof smtp }} options */
export function createMailService({ storage, key, send = smtp }) {
  const keyReady = Buffer.isBuffer(key) && key.length === 32
  /** @type {number[]} */
  let tests = []
  let testing = false

  /** @param {Sealed} account */
  function hasPassword(account) {
    if (!keyReady || !account.credential) return false
    try {
      unseal(key, account)
      return true
    } catch { return false }
  }
  /** @param {Stored} config */
  function settings(config) {
    const { enabled, origin, revision, policies = defaultPolicies, routing = defaultRouting } = config
    const accounts = (config.routing?.accounts ?? []).map(account => ({
      ...smtpFields(account), id: account.id, name: account.name, enabled: account.enabled, hasPassword: hasPassword(account),
    }))
    return { ...smtpFields(config), enabled, origin, revision, policies, keyReady, hasPassword: hasPassword(config),
      routing: { primaryEnabled: routing.primaryEnabled, accounts, pools: routing.pools, routes: routing.routes } }
  }
  /** @param {number} revision */
  async function current(revision) {
    const config = await storage.config() ?? defaults
    check(config.revision === revision, '系统邮箱配置已变更，请刷新后重试', 409)
    return config
  }

  /** @param {Stored} config @param {Outgoing} message @param {string} [target] */
  async function deliver(config, message, target) {
    check(keyReady, '服务端尚未配置邮箱密钥', 503)
    check(isMailAddress(message.to), '请填写有效的收件邮箱')
    const routing = config.routing ?? defaultRouting
    const selected = target ?? routeTarget(routing, 'scene' in message ? message.scene : 'default')
    const ids = activeMembers(routing, selected)
    check(ids.length > 0, '未找到可用的发信账号', 409)
    const deadline = Date.now() + 25000
    for (const [index, id] of ids.entries()) {
      // Revocation or edits on another instance must stop an in-flight fallback.
      if (index) await current(config.revision)
      const account = id === primaryId ? config : config.routing?.accounts.find(item => item.id === id)
      const another = index + 1 < ids.length
      if (!account?.credential) {
        if (another) continue
        check(false, '请先保存系统邮箱配置', 409)
        return
      }
      let password
      try {
        password = unseal(key, account)
      } catch (error) {
        if (another) continue
        throw error
      }
      const { subject, text, html } = 'render' in message ? message.render({
        senderName: account.senderName, origin: config.origin, policies: config.policies,
      }) : message
      check(typeof subject === 'string' && !/[\r\n]/.test(subject) && typeof text === 'string')
      try {
        const { enabled, origin, revision } = config
        await send({ ...smtpFields(account), enabled, origin, revision, password },
          { to: message.to, subject, text, ...(html !== undefined && { html }) })
        return { account: routeName(routing, id), fallback: index > 0 }
      } catch (error) {
        // Never log or return raw transport errors, which may contain credentials.
        const failure = /** @type {Parameters<typeof canFallback>[0]} */ (error ?? {})
        if (another && Date.now() < deadline && canFallback(failure)) continue
        if (failure.code === 'EAUTH') check(false, 'SMTP 认证失败，请检查账号和授权码', 502)
        if (failure.code === 'ETIMEDOUT' || failure.code === 'EABORT') check(false, 'SMTP 发送超时，请稍后重试', 504)
        check(false, '邮件发送失败，请检查 SMTP 配置及网络连接', 502)
      }
    }
  }
  return {
    settings: async () => settings(await storage.config() ?? defaults),
    /** @param {string} session @param {Settings & {password?: string, routing?:MailRouting}} input */
    async save(session, input) {
      check(keyReady, '服务端尚未配置邮箱密钥', 503)
      const previous = await current(input.revision)
      const policies = input.policies === undefined ? previous.policies ?? defaultPolicies : input.policies
      check(validPolicies(policies), '邮件策略或模板无效，请检查各场景的配置')
      const revision = previous.revision + 1
      const templatesOnly = input.policies !== undefined && input.host === undefined && !previous.host && input.routing === undefined
      const routing = input.routing === undefined ? previous.routing : prepareRouting(input.routing, previous.routing, key)
      if (!templatesOnly) check(typeof input.enabled === 'boolean')
      const next = templatesOnly ? { ...previous, policies, revision } : {
        ...prepare(input, previous, key), enabled: input.enabled, origin: onlineOrigin(clean(input.origin ?? '', 512)),
        revision, policies, routing,
      }
      await storage.saveConfig(session, input.revision, next)
      return settings(next)
    },
    /** @param {Outgoing} message @param {number} expectedRevision */
    async send(message, expectedRevision) {
      const config = await current(expectedRevision)
      check(config.enabled, '系统邮件提醒已停用', 409)
      await deliver(config, message)
    },
    /** @param {string} to @param {number} revision @param {MailScene} [scene] @param {string} [target] */
    async test(to, revision, scene, target) {
      const config = await current(revision)
      check(isMailAddress(to), '请填写有效的收件邮箱')
      check(scene === undefined || scenes.includes(scene), '邮件场景无效')
      const routing = config.routing ?? defaultRouting
      check(target === undefined || (!scene && typeof target === 'string' && activeMembers(routing, target).length), '测试通道无效或已停用')
      const now = Date.now()
      tests = tests.filter((time) => now - time < 60000)
      check(!testing && tests.length < 5, '测试邮件发送过于频繁，请稍后重试', 429)
      testing = true
      tests.push(now)
      try {
        return await deliver(config, scene ? { to, scene, render(context) {
          const example = sampleMail(scene, context)
          const note = '这是场景测试邮件，示例数据不用于实际操作。'
          return { subject: '【测试】' + example.subject, text: example.text + '\n\n' + note,
            ...('html' in example && { html: example.html + '<hr>' + plainHtml(note) }) }
        } } : { to, subject: 'SibTrack 系统邮箱测试', text: '这是一封来自 SibTrack 的测试邮件，系统邮箱已成功发送。' }, target)
      } finally {
        testing = false
      }
    },
  }
}
