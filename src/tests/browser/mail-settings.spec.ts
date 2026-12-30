import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const server = {
  enabled: false, host: '', port: 465, secure: true, user: '', from: '', senderName: 'SibTrack', origin: '',
  hasPassword: false, revision: 0, keyReady: true,
}
const configured = {
  ...server, host: 'smtp.example.org', user: 'alerts', from: 'alerts@example.org', hasPassword: true, revision: 1,
}
const events = { assigned: true, mentioned: true, status: true }
const email = 'dev@example.org'

async function start(page: Page, settings: object, admin = true, noProjects = false) {
  const data: Workspace = {
    actor: 1,
    members: [{ id: 1, name: '小林', role: admin ? '项目管理员' : '开发工程师', projects: [1] }],
    projects: noProjects ? [] : [{ id: 1, name: '客户端' }], issues: [], seen: {},
  }
  const title = admin ? '系统邮箱' : '邮件提醒'
  const reads: string[] = []
  await page.route('**/team/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'mail', ...data } })
    if (path === (admin ? '/team/api/admin/mail' : '/team/api/mail') && req.method() === 'GET') {
      reads.push(req.headers()['x-sib-actor'])
      return route.fulfill({ json: settings })
    }
    return route.abort()
  })
  await page.goto('/')
  if (!noProjects) {
    if (page.viewportSize()!.width < 920) await button(page, '展开导航').click()
    await button(page, admin ? '系统管理' : '账号菜单').click()
    if (!admin) await expect(button(page, '系统邮箱')).toHaveCount(0)
  }
  if (noProjects && admin) await button(page, '系统管理').click()
  expect(reads).toHaveLength(0)
  await button(page, title).click()
  const dialog = page.getByRole('dialog', { name: title })
  await expect(dialog.getByLabel(admin ? 'SMTP 服务器' : '收件邮箱')).toBeVisible()
  expect(reads).toEqual(['1'])
  return dialog
}

async function fits(dialog: Locator) {
  expect(await dialog.evaluate(node => [node, ...node.querySelectorAll('.dialog-body, footer, .mail-footer > div')]
    .every(el => el.scrollWidth <= el.clientWidth + 1))).toBeTruthy()
}

test('admin saves and tests a disabled SMTP account, then enables it without resending its secret', async ({ page }) => {
  const dialog = await start(page, server)
  const writes: unknown[] = []
  await page.route('**/team/api/admin/mail**', route => {
    const req = route.request()
    writes.push(req.postDataJSON())
    return route.fulfill({ json: req.url().endsWith('/test') ? { ok: true }
      : { ...configured, revision: writes.length, enabled: writes.length > 1 } })
  })
  const password = dialog.getByLabel('密码或授权码')
  await dialog.getByLabel('SMTP 服务器').fill(configured.host)
  await expect(dialog.getByLabel('SMTP 账号')).toHaveAttribute('autocomplete', 'username')
  await dialog.getByLabel('SMTP 账号').fill(configured.user)
  await dialog.getByLabel('发件邮箱').fill(configured.from)
  await dialog.getByLabel('测试收件邮箱').fill(email)
  await expect(button(page, '发送测试邮件')).toBeDisabled()
  await button(page, '保存配置').click()
  await expect(password).toBeFocused()
  await password.fill('test-secret')
  await button(page, '保存配置').click()
  await expect(password).toHaveValue('')
  await expect(password).toHaveAttribute('type', 'password')
  await button(page, '发送测试邮件').click()
  await expect(dialog.getByRole('status')).toContainText('测试邮件已发送')
  await dialog.getByLabel('测试收件邮箱').fill('other@example.org')
  await expect(dialog.getByRole('status')).toBeHidden()
  await dialog.getByLabel('启用工作区邮件提醒').check()
  await button(page, '保存配置').click()
  await expect(dialog.getByRole('status')).toContainText('配置已保存')
  const { hasPassword, keyReady, ...payload } = configured
  expect(writes).toEqual([
    { ...payload, actor: 1, password: 'test-secret', revision: 0 },
    { actor: 1, to: email, revision: 1 },
    { ...payload, actor: 1, enabled: true },
  ])
  await fits(dialog)
})

test('changing the SMTP endpoint requires a fresh secret and hides sensitive server errors', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const dialog = await start(page, configured)
  const secret = 'replaced-secret'
  await page.route('**/team/api/admin/mail', route =>
    route.fulfill({ status: 400, json: { message: '拒绝了密码 ' + secret } }))
  await dialog.getByLabel('加密方式').selectOption('starttls')
  await expect(dialog.getByLabel('端口')).toHaveValue('587')
  await button(page, '保存配置').click()
  const password = dialog.getByLabel('密码或授权码')
  await expect(password).toBeFocused()
  await password.fill(secret)
  await button(page, '保存配置').click()
  await expect(dialog.getByRole('alert')).toContainText('未收到服务端确认')
  await expect(dialog).not.toContainText(secret)
  await expect(password).toHaveValue(secret)
  await fits(dialog)
})

test('administrators without projects see the server configuration in read-only mode without a key', async ({ page }) => {
  const dialog = await start(page, { ...server, keyReady: false }, true, true)
  await expect(dialog.getByRole('alert')).toContainText('SIB_MAIL_KEY')
  await expect(dialog.getByLabel('SMTP 服务器')).toBeDisabled()
  await expect(button(page, '保存配置')).toBeDisabled()
  await expect(button(page, '发送测试邮件')).toBeDisabled()
})

test('a restored database with a new mail key requires re-entering the credential', async ({ page }) => {
  const dialog = await start(page, { ...configured, hasPassword: false })
  await expect(dialog.getByRole('alert')).toContainText('无法解密')
  await expect(dialog.getByLabel('密码或授权码')).toHaveAttribute('required', '')
  await expect(button(page, '发送测试邮件')).toBeDisabled()
})

test('members verify a new address, change their own subscriptions and unlink it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const dialog = await start(page, { available: true, email: '', ...events }, false)
  const writes: unknown[] = []
  await page.route('**/team/api/mail**', route => {
    const req = route.request()
    const { code, actor, ...prefs } = req.postDataJSON()
    writes.push(req.postDataJSON())
    return route.fulfill({ json: req.url().endsWith('/code') ? { ok: true } : { available: true, ...prefs } })
  })
  await dialog.getByLabel('收件邮箱').fill(email)
  await button(page, '发送验证码').click()
  await expect(dialog.getByRole('status')).toContainText('10 分钟内有效')
  await expect(dialog.getByRole('button', { name: /秒后重发/ })).toBeDisabled()
  await fits(dialog)
  const code = dialog.getByLabel('邮箱验证码')
  await code.fill('234')
  await button(page, '保存设置').click()
  await expect(code).toBeFocused()
  await code.fill('012345')
  await button(page, '保存设置').click()
  await expect(code).toBeHidden()
  await dialog.getByLabel('收件邮箱').fill('dev@EXAMPLE.ORG')
  await expect(code).toBeHidden()
  await dialog.getByLabel('评论中有人 @我').uncheck()
  await button(page, '保存设置').click()
  await expect(dialog.getByRole('status')).toContainText('设置已保存')
  await fits(dialog)
  page.once('dialog', confirm => confirm.accept())
  await button(page, '解除绑定').click()
  await expect(dialog.getByLabel('收件邮箱')).toHaveValue('')
  expect(writes).toEqual([
    { actor: 1, email },
    { actor: 1, email, ...events, code: '012345' },
    { actor: 1, email, ...events, mentioned: false },
    { actor: 1, email: '', ...events, mentioned: false },
  ])
})

test('a disabled mail service preserves control over existing subscriptions', async ({ page }) => {
  const dialog = await start(page, { available: false, email, ...events }, false)
  await expect(dialog.getByLabel('收件邮箱')).toBeDisabled()
  await expect(button(page, '解除绑定')).toBeEnabled()
  await dialog.getByLabel('缺陷分派给我').uncheck()
  await expect(button(page, '保存设置')).toBeEnabled()
})
