import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'
import { defaultPolicies } from '../../shared/mail-policies.mjs'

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
  expect(await dialog.evaluate(node => [node, ...node.querySelectorAll('.dialog-body, footer, .mail-footer > div, .mail-main, .mail-nav')]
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

test('admin edits and tests saved scenario templates without losing drafts or changing subscriptions', async ({ page }) => {
  const settings = { ...configured, policies: defaultPolicies, origin: 'https://team.example.org' }
  const dialog = await start(page, settings)
  const writes: { policies: typeof defaultPolicies }[] = []
  await page.route('**/team/api/admin/mail**', route => {
    const body = route.request().postDataJSON()
    writes.push(body)
    return route.fulfill({ json: route.request().url().endsWith('/test') ? { ok: true }
      : { ...settings, policies: body.policies, revision: 2 } })
  })
  await dialog.getByLabel('测试收件邮箱').fill(email)
  await button(page, '评论提及').click()
  await dialog.getByLabel('启用评论提及提醒').uncheck()
  await button(page, '状态变更').click()
  await dialog.getByLabel('触发条件').selectOption('accept')
  const preview = dialog.getByRole('region', { name: '邮件预览' })
  await expect(preview).toContainText('待验证 → 已关闭')
  await expect(preview).toContainText('https://team.example.org/team#42')
  await dialog.getByLabel('附带缺陷链接').uncheck()
  await dialog.getByLabel('邮件主题').fill('处理结果：')
  await button(page, '插入新状态').click()
  await expect(preview).toContainText('处理结果：已关闭')
  await expect(preview).not.toContainText('team#42')
  await dialog.getByLabel('邮件正文').fill('{{错误变量}}')
  await expect(dialog.getByRole('alert')).toContainText('模板变量')
  await button(page, '登录验证码').click()
  await expect(preview).toContainText('000000')
  await dialog.getByLabel('邮件签名').fill('安全中心')
  await button(page, '保存配置').click()
  await expect(dialog.getByLabel('邮件主题')).toHaveValue('处理结果：{{新状态}}')
  expect(writes).toHaveLength(0)
  await dialog.getByLabel('邮件正文').fill('工单 {{缺陷编号}} 已处理')
  await expect(button(page, '发送测试邮件')).toBeDisabled()
  await button(page, '保存配置').click()
  await expect(dialog.getByRole('status')).toContainText('配置已保存')
  await button(page, '发送测试邮件').click()
  await expect(dialog.getByRole('status')).toContainText('测试邮件已发送')
  expect(writes[0].policies.mentioned.enabled).toBe(false)
  expect(writes[0].policies.login.body).toBe('安全中心')
  expect(writes[0].policies.status).toMatchObject({ trigger: 'accept', link: false, body: '工单 {{缺陷编号}} 已处理' })
  expect(writes[1]).toEqual({ actor: 1, revision: 2, scene: 'status', to: email })
  await button(page, '恢复默认模板').click()
  await expect(dialog.getByLabel('邮件主题')).toHaveValue(defaultPolicies.status.subject)
  await expect(dialog.getByLabel('触发条件')).toHaveValue('accept')
  await fits(dialog)
})

test('rich mail editor previews Markdown and HTML, preserves the source and restores the saved format', async ({ page }) => {
  const settings = { ...configured, policies: structuredClone(defaultPolicies) }
  const dialog = await start(page, settings)
  await page.route('**/team/api/admin/mail', route => {
    if (route.request().method() === 'POST') settings.policies = route.request().postDataJSON().policies
    return route.fulfill({ json: settings })
  })
  await button(page, '缺陷指派').click()
  await button(page, 'Markdown').click()
  const body = dialog.getByLabel('邮件正文', { exact: true })
  const preview = dialog.frameLocator('iframe[title="邮件正文预览"]')
  await body.fill('## 缺陷 {{缺陷编号}}\n\n待处理')
  await body.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length - 3, el.value.length))
  await button(page, '加粗').click()
  const source = '## 缺陷 {{缺陷编号}}\n\n**待处理**'
  await expect(body).toHaveValue(source)
  await expect(preview.locator('h2')).toHaveText('缺陷 SIB-42')
  await expect(preview.locator('strong')).toHaveText('待处理')
  await button(page, '纯文本副本').click()
  await expect(dialog.locator('.mail-copy')).toContainText('待处理')
  await expect(dialog.locator('.mail-copy')).not.toContainText('**')
  await button(page, 'HTML').click()
  await expect(body).toHaveValue(source)
  await body.fill('<p><b>{{发件人}}</b> 指派 {{缺陷编号}}</p><img src="https://example.org/pixel">')
  await expect(preview.locator('p')).toHaveText('SibTrack 指派 SIB-42')
  await expect(preview.locator('img')).toHaveCount(0)
  await expect(dialog.locator('iframe')).toHaveAttribute('sandbox', '')
  await button(page, '登录验证码').click()
  await button(page, 'Markdown').click()
  await dialog.getByLabel('邮件签名（选填）').fill('**{{发件人}}** 安全中心')
  await expect(preview.locator('body')).toContainText('000000')
  await expect(preview.locator('strong')).toHaveText('SibTrack')
  await button(page, '保存配置').click()
  await expect(dialog.getByRole('status')).toContainText('已保存')
  expect(settings.policies.login.format).toBe('markdown')
  expect(settings.policies.assigned.format).toBe('html')
  await button(page, '完成').click()
  await button(page, '系统邮箱').click()
  await button(page, '缺陷指派').click()
  await expect(button(page, 'HTML')).toHaveAttribute('aria-pressed', 'true')
  await expect(preview.locator('b')).toHaveText('SibTrack')
  for (const width of [320, 375, 800, 860, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(dialog)
  }
  await button(page, '恢复默认模板').click()
  await expect(button(page, '纯文本')).toHaveAttribute('aria-pressed', 'true')
  await expect(body).toHaveValue(defaultPolicies.assigned.body)
})

test('mobile administrators can prepare templates before configuring SMTP', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const dialog = await start(page, { ...server, policies: defaultPolicies })
  const saved = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/admin/mail'))
  await page.route('**/team/api/admin/mail', route =>
    route.fulfill({ json: { ...server, policies: route.request().postDataJSON().policies, revision: 1 } }))
  await button(page, '缺陷指派').click()
  await dialog.getByLabel('触发条件').selectOption('create')
  await button(page, '邮箱验证').click()
  await dialog.getByLabel('邮件签名').fill('来自 {{发件人}}')
  await expect(dialog.getByRole('region', { name: '邮件预览' })).toContainText('来自 SibTrack')
  await fits(dialog)
  await button(page, '保存配置').click()
  await expect(dialog.getByRole('status')).toContainText('配置已保存')
  expect(Object.keys((await saved).postDataJSON()).sort()).toEqual(['actor', 'policies', 'revision'])
  await button(page, '缺陷指派').click()
  await expect(dialog.getByLabel('触发条件')).toHaveValue('create')
  await expect(button(page, '发送测试邮件')).toBeDisabled()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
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
