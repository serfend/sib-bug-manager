import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { isMailAddress, mailAvailable as available } from '../notifications/mail.mjs'
import { bindingCodeMinutes, codeMail } from '../../shared/mail-policies.mjs'
import { check } from '../workspace/workspace-rules.mjs'

const defaults = { email: '', assigned: true, mentioned: true, status: true }
const minute = 60000

function address(value) {
  check(typeof value === 'string' && isMailAddress(value.trim()), '请填写有效的收件邮箱')
  const [name, domain] = value.trim().split('@')
  return name + '@' + domain.toLowerCase()
}

function proof(key, actor, email, time, code) {
  return createHmac('sha256', key).update(JSON.stringify(['mail-code', actor, email, time, code])).digest()
}

function verified(key, actor, email, code, profile) {
  const { challenge, sentAt } = profile
  if (!key || !challenge || Date.now() - sentAt >= bindingCodeMinutes * minute || typeof code !== 'string' || !/^\d{6}$/.test(code))
    return false
  return timingSafeEqual(proof(key, actor, email, sentAt, code), Buffer.from(challenge.digest, 'hex'))
}

export function mountMailPreferences(router, { storage, mail, key, confirmPassword }) {
  let sending = 0
  const result = (profile, config) => ({ ...(profile.preferences ?? defaults), available: available(config, 'verify'),
    ...(profile.loginEmail && { emailLogin: true }) })

  // Assignment UI needs only channel and scenario availability, never an address or subscription.
  router.get('/api/mail/availability', async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    const config = await mail.settings()
    res.json({ available: available(config, 'assigned') && config.policies.assigned.enabled })
  })
  router.get('/api/mail', async (req, res) => {
    res.json(result(await storage.profile(req.sibSession), await mail.settings()))
  })
  router.use('/api/mail', (req, _res, next) => {
    check(req.is('application/json') && req.body, '请求格式不正确')
    check(req.body.actor === req.sibActor.id, '请确认当前账号', 409)
    next()
  })
  router.post('/api/mail/code', async (req, res) => {
    const email = address(req.body.email)
    const config = await mail.settings()
    check(available(config, 'verify'), '系统邮件提醒尚未启用', 409)
    check(sending < 4, '邮件发送繁忙，请稍后重试', 429)
    sending++
    try {
      const code = String(randomInt(1000000)).padStart(6, '0')
      // Reserve the cooldown before SMTP, including on other instances. No DB lock during I/O.
      await storage.profile(req.sibSession, (profile) => {
        const sentAt = Date.now()
        check(!profile.sentAt || sentAt - profile.sentAt >= minute, '请在 60 秒后重新获取验证码', 429)
        const digest = proof(key, req.sibActor.id, email, sentAt, code).toString('hex')
        return { ...profile, sentAt, challenge: { digest, attempts: 5 } }
      })
      await mail.send({ to: email, scene: 'verify', render: context => codeMail('verify', code, context) }, config.revision)
      res.json({ ok: true })
    } finally {
      sending--
    }
  })
  router.post('/api/mail', async (req, res) => {
    const { actor, assigned, mentioned, status, code, emailLogin, password } = req.body
    const email = req.body.email === '' ? '' : address(req.body.email)
    check([assigned, mentioned, status].every((v) => typeof v === 'boolean'), '请选择需要的提醒类型')
    check(emailLogin === undefined || typeof emailLogin === 'boolean')
    const config = await mail.settings()
    if (emailLogin && password !== undefined) await confirmPassword(actor, password)
    const next = await storage.profile(req.sibSession, (profile) => {
      const { sentAt, challenge } = profile
      if (!email) return { sentAt }
      const changed = profile.preferences?.email !== email
      const keepLogin = !changed && profile.loginEmail && emailLogin !== false
      if (emailLogin && !keepLogin) {
        check(available(config), '系统邮件提醒尚未启用', 409)
        check(password !== undefined, '开启验证码登录需要确认当前密码')
      }
      if (changed) {
        check(available(config, 'verify'), '系统邮件提醒尚未启用', 409)
        if (!verified(key, actor, email, code, profile)) {
          // Return instead of throwing so the failed attempt commits before the HTTP error.
          if (challenge && --challenge.attempts === 0) delete profile.challenge
          return profile
        }
      }
      // Existing notification inboxes (including shared ones) are not login credentials by default.
      return { sentAt, preferences: { email, assigned, mentioned, status },
        ...(keepLogin ? { loginEmail: profile.loginEmail, loginCode: profile.loginCode }
          : emailLogin ? { loginEmail: email.toLowerCase() } : {}) }
    })
    check(!email || next.preferences?.email === email, '验证码错误或已失效，请核对后重试')
    res.json(result(next, config))
  })
}
