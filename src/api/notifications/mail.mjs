// @ts-check
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import nodemailer from 'nodemailer'
import { httpOrigin } from '../../shared/http.mjs'
import { check } from '../workspace/workspace-rules.mjs'

/**
 * @typedef {{ enabled: boolean, host: string, port: number, secure: boolean, user: string,
 *   from: string, senderName: string, origin: string, revision: number }} Settings
 * @typedef {Settings & { credential: string }} Stored
 * @typedef {{ to: string, subject: string, text: string }} Message
 * @typedef {{ config(): Stored | undefined | Promise<Stored | undefined>,
 *   saveConfig(session: string, revision: number, next: Stored): void | Promise<unknown> }} Storage
 */
const defaults = {
  enabled: false, host: '', port: 465, secure: true, user: '', from: '',
  senderName: 'SibTrack', origin: '', revision: 0, credential: '',
}

/** @param {string} value */
function hostname(value) {
  return value.length <= 253 && value.split('.').every((label) =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}

/** @param {unknown} value @returns {value is string} */
export function isMailAddress(value) {
  if (typeof value !== 'string' || value.length > 254) return false
  const [local, domain, extra] = value.split('@')
  return extra === undefined && !!domain && domain.includes('.') && hostname(domain) &&
    local.length <= 64 && /^[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+)*$/i.test(local)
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

/** @param {Stored} config */
function publicFields({ enabled, host, port, secure, user, from, senderName, origin, revision }) {
  return { enabled, host, port, secure, user, from, senderName, origin, revision }
}

// Bind the saved credential to its SMTP destination, including the TLS mode.
/** @param {Settings} config */
function endpoint({ host, port, secure, user }) {
  return JSON.stringify([host, port, secure, user])
}

/** @param {Buffer} key @param {Settings} config @param {string} password */
function seal(key, config, password) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(endpoint(config)))
  const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64')
}

/** @param {Buffer} key @param {Stored} config */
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

/** @param {Settings & {password?: string}} input @param {Stored} previous @param {Buffer} key */
function prepare(input, previous, key) {
  const { enabled, secure, port, password = '' } = input
  const host = clean(input.host, 253).toLowerCase()
  const from = clean(input.from, 254)
  const user = clean(input.user, 254)
  const senderName = clean(input.senderName ?? '', 64) || defaults.senderName
  const origin = onlineOrigin(clean(input.origin ?? '', 512))
  check(typeof enabled === 'boolean' && typeof secure === 'boolean')
  check(hostname(host) || (isIP(host) && !host.includes('%')), '请填写 SMTP 主机名或 IP 地址')
  check(Number.isInteger(port) && port >= 1 && port <= 65535, 'SMTP 端口应为 1 到 65535')
  check(user, '请填写 SMTP 账号')
  check(isMailAddress(from), '请填写有效的发件邮箱')
  const next = { enabled, host, port, secure, user, from, senderName, origin, revision: previous.revision + 1 }
  if (password === '') {
    check(previous.credential && endpoint(previous) === endpoint(next), '请填写 SMTP 密码或授权码')
    unseal(key, previous)
    return { ...next, credential: previous.credential }
  }
  check(clean(password, 1024), '请填写 SMTP 密码或授权码')
  return { ...next, credential: seal(key, next, password) }
}

/** @param {Settings & {password: string}} config @param {Message} message */
async function smtp(config, { to, subject, text }) {
  const { host, port, secure, user, password, from, senderName } = config
  const transport = nodemailer.createTransport({
    host, port, secure, requireTLS: !secure, tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user, pass: password }, forceAuth: true,
    disableFileAccess: true, disableUrlAccess: true,
    connectionTimeout: 8000, greetingTimeout: 5000, socketTimeout: 10000,
  })
  try {
    await transport.sendMail({
      from: { name: senderName, address: from }, to: { name: '', address: to }, subject, text,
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

  /** @param {Stored} config */
  function settings(config) {
    // A restored database can belong to a different key. Require a new credential
    // rather than telling members the service is available until SMTP fails.
    let hasPassword = false
    if (keyReady && config.credential) {
      try {
        unseal(key, config)
        hasPassword = true
      } catch {}
    }
    return { ...publicFields(config), hasPassword, keyReady }
  }
  /** @param {number} revision */
  async function current(revision) {
    const config = await storage.config() ?? defaults
    check(config.revision === revision, '系统邮箱配置已变更，请刷新后重试', 409)
    return config
  }
  /** @param {Stored} config @param {Message} message */
  async function deliver(config, message) {
    check(keyReady, '服务端尚未配置邮箱密钥', 503)
    check(config.credential, '请先保存系统邮箱配置', 409)
    check(isMailAddress(message.to), '请填写有效的收件邮箱')
    check(typeof message.subject === 'string' && !/[\r\n]/.test(message.subject) && typeof message.text === 'string')
    const password = unseal(key, config)
    try {
      await send({ ...publicFields(config), password }, message)
    } catch (error) {
      // SMTP errors may echo credentials, addresses, server replies or message content.
      const code = error instanceof Error && 'code' in error && error.code
      if (code === 'EAUTH') check(false, 'SMTP 认证失败，请检查账号和授权码', 502)
      if (code === 'ETIMEDOUT' || code === 'EABORT') check(false, 'SMTP 发送超时，请稍后重试', 504)
      check(false, '邮件发送失败，请检查 SMTP 配置及网络连接', 502)
    }
  }
  return {
    settings: async () => settings(await storage.config() ?? defaults),
    /** @param {string} session @param {Settings & {password?: string}} input */
    async save(session, input) {
      check(keyReady, '服务端尚未配置邮箱密钥', 503)
      const next = prepare(input, await current(input.revision), key)
      await storage.saveConfig(session, input.revision, next)
      return settings(next)
    },
    /** @param {Message} message @param {number} expectedRevision */
    async send(message, expectedRevision) {
      const config = await current(expectedRevision)
      check(config.enabled, '系统邮件提醒已停用', 409)
      await deliver(config, message)
    },
    /** @param {string} to @param {number} revision */
    async test(to, revision) {
      const config = await current(revision)
      check(isMailAddress(to), '请填写有效的收件邮箱')
      const now = Date.now()
      tests = tests.filter((time) => now - time < 60000)
      check(!testing && tests.length < 5, '测试邮件发送过于频繁，请稍后重试', 429)
      testing = true
      tests.push(now)
      try {
        await deliver(config, { to, subject: 'SibTrack 系统邮箱测试', text: '这是一封来自 SibTrack 的测试邮件，系统邮箱已成功发送。' })
      } finally {
        testing = false
      }
    },
  }
}
