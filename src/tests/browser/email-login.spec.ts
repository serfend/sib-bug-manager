import { expect, test, type Page } from '@playwright/test'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })
const email = 'lin@example.org'

test('enable a private login mailbox, request a code and sign in after a retry', async ({ page }) => {
  const inbox: string[] = []
  const service = await startService({
    port: 0, filename: ':memory:', frontend: webFrontend(undefined, { storage: null }),
    mailKeyHex: '46'.repeat(32), sendMail: async (_: unknown, message: { text: string }) => {
      inbox.push(message.text.match(/\b\d{6}\b/)![0])
    },
  })
  try {
    const post = async (path: string, data: object) => {
      const response = await page.request.post(service.url + '/team/api/' + path, { data })
      expect(response.ok()).toBeTruthy()
      return response.json()
    }
    const { member: actor } = await post('auth/register', { login: 'chen', name: '陈林', password })
    await post('admin/mail', { actor, revision: 0, enabled: true, host: 'smtp.example.org', port: 465,
      secure: true, from: 'notify@example.org', user: 'test', password, senderName: 'SibTrack', origin: '' })
    await page.goto(service.url + '/team')
    await button(page, '邮件提醒').click()
    await field(page, '收件邮箱').fill(email)
    await button(page, '发送验证码').click()
    await expect(page.getByRole('dialog')).toContainText('10 分钟内有效')
    await field(page, '邮箱验证码').fill(inbox.pop()!)
    const allow = field(page, '启用验证码登录')
    await expect(allow).not.toBeChecked()
    await allow.check()
    await button(page, '保存设置').click()
    await expect(field(page, '当前密码')).toBeFocused()
    await field(page, '当前密码').fill(password)
    await button(page, '保存设置').click()
    await expect(page.getByRole('dialog')).toContainText('邮件提醒设置已保存')
    await expect(field(page, '当前密码')).toHaveCount(0)
    await button(page, '完成').click()
    await button(page, '退出登录').click()
    await field(page, '登录账号').fill(email)
    await field(page, '验证码登录').check()
    await expect(field(page, '邮箱地址')).toHaveValue(email)
    await field(page, '邮箱地址').press('Enter')
    const otp = field(page, '邮箱验证码')
    await expect(otp).toBeFocused()
    await expect.poll(() => inbox.length).toBe(1)
    const code = inbox.pop()!
    await otp.fill('0a1')
    await expect(otp).toHaveValue('01')
    await expect(button(page, '登录')).toBeDisabled()
    await field(page, '密码登录').check()
    await expect(field(page, '登录账号')).toHaveValue(email)
    await field(page, '验证码登录').check()
    await expect(otp).toHaveValue('')
    await expect(page.getByRole('button', { name: /秒后重发/ })).toBeDisabled()
    await page.setViewportSize({ width: 320, height: 640 })
    await otp.fill(code === '000000' ? '123456' : '000000')
    await button(page, '登录').click()
    await expect(page.getByRole('alert')).toContainText('验证码错误')
    expect(await page.locator('.sign-page').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await otp.evaluate((el, code) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text', code.slice(0, 3) + ' ' + code.slice(3))
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
    }, code)
    await expect(otp).toHaveValue(code)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await otp.press('Enter')
    await expect(page.getByRole('heading')).toHaveText('创建首个项目')
    expect((await page.request.get(service.url + '/team/api/auth/status').then(r => r.json())).member).toBe(actor)
  } finally {
    await service.close()
  }
})

test('resend timer, expiry, address change and disabled mail', async ({ page }) => {
  await page.clock.install()
  let emailLogin = true
  await page.route('**/team/api/auth/status', route => route.fulfill({ json: { initialized: true, emailLogin } }))
  await page.route('**/team/api/auth/login-code', route => route.fulfill({ status: 202, json: { ok: true } }))
  await page.goto('/team')
  await field(page, '验证码登录').check()
  await field(page, '邮箱地址').fill('incomplete')
  await button(page, '发送验证码').click()
  await expect(page.getByRole('alert')).toContainText('邮箱地址')
  await field(page, '邮箱地址').fill(email)
  await button(page, '发送验证码').click()
  await expect(page.getByText(/秒后重发/)).toBeVisible()
  await page.clock.fastForward(61000)
  await expect(button(page, '重新发送')).toBeEnabled()
  await page.clock.fastForward(240000)
  await expect(page.getByRole('status')).toContainText('已过期')
  await button(page, '重新发送').click()
  await expect(page.getByText(/秒后重发/)).toBeVisible()
  await field(page, '邮箱验证码').fill('012345')
  await field(page, '邮箱地址').fill('other@example.org')
  await expect(field(page, '邮箱验证码')).toHaveValue('')
  await expect(button(page, '发送验证码')).toBeEnabled()
  emailLogin = false
  await page.reload()
  await field(page, '验证码登录').check()
  await expect(button(page, '发送验证码')).toBeDisabled()
  await expect(page.getByRole('status')).toContainText('请使用密码登录')
  await field(page, '密码登录').check()
  await expect(field(page, '密码')).toBeEditable()
})
