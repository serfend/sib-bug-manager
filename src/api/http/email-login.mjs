import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { isMailAddress, loginCodeMinutes, loginResendSeconds } from '../../shared/mail-address.mjs'
import { mailAvailable } from '../notifications/mail.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { clientIp } from './client-info.mjs'

const minute = 60000
const unavailable = '验证码登录暂不可用，请使用密码登录'
const invalid = '验证码错误或已失效，请核对邮箱和最新验证码'

function address(value) {
  const email = typeof value === 'string' && value.trim().toLowerCase()
  check(isMailAddress(email), '请输入有效的邮箱地址')
  return email
}

function proof(key, member, email, revision, time, code) {
  return createHmac('sha256', key).update(JSON.stringify(['login-code', member, email, revision, time, code])).digest()
}

export function mountEmailLogin(router, { accounts, mail, key, issueSession, ticket, broadcast }) {
  const rates = new Map()
  let sending = 0
  async function config(req, action, limit) {
    const now = Date.now()
    for (const [ip, rate] of rates) if (rate.until <= now) rates.delete(ip)
    const ip = clientIp(req)
    const rate = rates.get(ip) ?? { send: 0, login: 0, until: now + minute }
    check(rate[action] < limit && (rates.has(ip) || rates.size < 2048), '尝试次数过多，请稍后重试', 429)
    rate[action]++
    rates.set(ip, rate)
    const settings = await mail.settings()
    check(mailAvailable(settings), unavailable, 503)
    return settings.revision
  }

  function reserve(email, revision) {
    const code = String(randomInt(1000000)).padStart(6, '0')
    return accounts.emailLogin(email, (profile, member) => {
      const now = Date.now()
      const last = profile.loginCode
      if (last && now - last.sentAt < loginResendSeconds * 1000) return
      const recent = last?.times.filter(time => now - time < 60 * minute) ?? []
      if (recent.length >= 10) return
      profile.loginCode = {
        digest: proof(key, member, email, revision, now, code).toString('hex'),
        sentAt: now, times: [...recent, now], attempts: 5,
      }
      return { digest: profile.loginCode.digest, message: {
        to: profile.preferences.email, subject: 'SibTrack 登录验证码',
        text: `你的 SibTrack 登录验证码是 ${code}，${loginCodeMinutes} 分钟内有效，仅可使用一次。请勿向任何人透露。若非本人操作，请忽略此邮件。`,
      } }
    })
  }

  router.post('/api/auth/login-code', async (req, res) => {
    const email = address(req.body.email)
    const revision = await config(req, 'send', 20)
    check(sending < 8, '邮件发送繁忙，请稍后重试', 429)
    sending++
    try {
      const reserved = await reserve(email, revision)
      // Never reveal registration, opt-in, cooldown or delivery through the public response.
      res.status(202).json({ ok: true })
      if (!reserved) return
      try {
        await mail.send(reserved.message, revision)
      } catch {
        console.warn('登录验证码邮件发送失败，请检查系统邮箱配置及网络连接')
        // Keep the cooldown. A late failure must not cancel a newer delivery.
        await accounts.emailLogin(email, profile => {
          if (profile.loginCode?.digest !== reserved.digest) return
          delete profile.loginCode.digest
          return {}
        })
      }
    } finally {
      sending--
    }
  })

  router.post('/api/auth/email-login', async (req, res) => {
    const email = address(req.body.email)
    const { code } = req.body
    check(typeof code === 'string' && /^[0-9]{6}$/.test(code), '请输入 6 位数字验证码')
    const revision = await config(req, 'login', 60)
    const rotating = !!ticket(req)
    await issueSession(req, res, 'email', async session => {
      const id = await accounts.emailLogin(email, (profile, member) => {
        const pending = profile.loginCode
        if (!pending?.digest || Date.now() - pending.sentAt >= loginCodeMinutes * minute) return
        const verified = timingSafeEqual(Buffer.from(pending.digest, 'hex'),
          proof(key, member, email, revision, pending.sentAt, code))
        if (verified || --pending.attempts === 0) delete pending.digest
        return { verified }
      }, { ...session, rotating })
      // Failed attempts must commit before returning the same error as an unknown address.
      check(id, invalid, 401)
      return id
    })
    if (rotating) broadcast()
  })
}
