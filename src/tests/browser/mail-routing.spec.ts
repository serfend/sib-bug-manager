import { expect, test } from '@playwright/test'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { password } from './account'

test('admins add accounts, reorder a pool, assign group and scene routes and see actual fallback', async ({ page }) => {
  const sent: string[] = []
  const server = await startService({
    filename: ':memory:', port: 0, frontend: webFrontend(undefined, { storage: null }),
    sendMail: async (smtp: { user: string }) => {
      sent.push(smtp.user)
      if (smtp.user === 'main') throw Object.assign(Error('private'), { code: 'EAUTH' })
    },
  })
  try {
    const api = server.url + '/team/api/'
    const { member: actor } = await page.request.post(api + 'auth/register', {
      data: { login: 'admin', name: '陈晨', password, project: '客户端' },
    }).then(r => r.json())
    const primary = { actor, enabled: true, revision: 0, host: 'smtp.example.org', port: 465,
      secure: true, user: 'main', from: 'main@example.org', senderName: '主发件人', password, origin: '' }
    expect((await page.request.post(api + 'admin/mail', { data: primary })).ok()).toBeTruthy()
    await page.goto(server.url + '/team')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('系统管理').click()
    await button('系统邮箱').click()
    const dialog = page.getByRole('dialog', { name: /系统邮箱/ })
    await dialog.getByRole('button', { name: '账号管理', exact: true }).click()
    await button('新增账号').click()
    const editor = page.getByRole('dialog', { name: '新增发信账号' })
    await editor.getByLabel('账号名称').fill('通知备用')
    await editor.getByLabel('SMTP 服务器').fill('smtp.example.org')
    await editor.getByLabel('SMTP 账号').fill('backup')
    await editor.getByLabel('密码或授权码').fill('never-return-this')
    await editor.getByLabel('发件邮箱').fill('backup@example.org')
    await editor.getByLabel('发件人名称').fill('备用发件人')
    await button('添加').click()
    await button('新增账号池').click()
    await page.getByLabel('账号池名称').fill('业务通知池')
    await button('通知备用').click()
    await button('主账号').click()
    await button('上移 主账号').click()
    await expect(page.locator('.mail-pool-member').first()).toContainText('主账号')
    await button('添加').click()
    await button('发信路由').click()
    const route = (name: string) => dialog.getByLabel(name + '发信通道', { exact: true })
    await route('业务提醒').selectOption({ label: '业务通知池 · 账号池' })
    await route('账号安全').selectOption({ label: '通知备用' })
    await route('登录验证码').selectOption('primary')
    await button('评论提及').click()
    await route('评论提及').selectOption({ label: '通知备用' })
    await expect(dialog.getByRole('region', { name: '邮件预览' })).toContainText('备用发件人')
    await button('保存配置').click()
    await expect(dialog.getByRole('status')).toContainText('配置已保存')
    const settings = await (await page.request.get(api + 'admin/mail')).json()
    expect(JSON.stringify(settings)).not.toContain('never-return-this')
    expect(settings.routing.routes.mentioned).toBe(settings.routing.accounts[0].id)
    expect(settings.routing.routes.reminders).toBe(settings.routing.pools[0].id)
    await button('缺陷指派').click()
    await dialog.getByLabel('测试收件邮箱').fill('test@example.org')
    await button('发送测试邮件').click()
    await expect(dialog.getByRole('status')).toContainText('已回退至 通知备用')
    expect(sent).toEqual(['main', 'backup'])
    await button('账号管理').click()
    await button('删除 通知备用').click()
    await expect(dialog.getByRole('alert')).toContainText('仍在使用')
    await button('编辑 通知备用').click()
    const edit = page.getByRole('dialog', { name: '编辑发信账号' })
    await expect(edit.getByLabel('密码或授权码')).toHaveValue('')
    await edit.getByRole('button', { name: '取消' }).click()
    await page.setViewportSize({ width: 320, height: 640 })
    for (const tab of ['账号管理', '发信路由', '状态变更', '登录验证码']) {
      await button(tab).click()
      expect(await dialog.locator('.mail-main, .mail-nav').evaluateAll(nodes =>
        nodes.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
    }
  } finally {
    await server.close()
  }
})
