import { expect, test, type Page } from '@playwright/test'
import { api, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('chat presence: live contact and conversation, idle recovery, manual states and privacy',
  async ({ page, browser }) => {
    const phone = await browser.newPage({ viewport: { width: 360, height: 780 }, hasTouch: true })
    try {
      await login(page)
      const invite = await page.request.post(api + 'admin/invites', { data: { role: '开发工程师', project: 1 } })
      const join = await phone.request.post(api + 'auth/register', {
        data: { login: 'chat-presence', password, name: '沈知夏', code: (await invite.json()).code },
      })
      expect(join.ok()).toBeTruthy()
      await phone.clock.install()
      await Promise.all([page.goto('/team#chat'), phone.goto('/team#chat')])
      const trigger = button(phone, '设置在线状态')
      await expect(trigger).toHaveText('在线')
      await button(page, '联系人').click()
      const row = page.locator('.contact-row').filter({ hasText: '沈知夏' })
      await expect(row.locator('.presence-text')).toHaveText('在线')
      await button(page, '与沈知夏私聊').click()
      await expect(page.locator('.chat-heading h2')).toContainText('沈知夏')
      const peer = page.locator('.chat-heading .presence-text')
      await expect(peer).toHaveText('在线')
      await button(page, '联系人').click()
      async function choose(status: string) {
        await trigger.tap()
        await phone.getByRole('dialog', { name: '设置在线状态' }).getByRole('button', { name: status, exact: true }).tap()
        await expect(trigger).toHaveText(status)
      }
      await choose('忙碌')
      await expect(peer).toHaveText('忙碌')
      await phone.clock.fastForward(301000)
      await expect(peer).toHaveText('离开')
      await expect(row.locator('.presence-text')).toHaveText('离开')
      await phone.keyboard.press('Shift')
      await expect(peer).toHaveText('忙碌')
      await choose('离开')
      await phone.keyboard.press('Shift')
      await expect(peer).toHaveText('离开')
      await choose('隐身')
      await expect(peer).toHaveText('离线')
      await phone.reload()
      await expect(trigger).toHaveText('隐身')
      await choose('在线')
      await expect(row.locator('.presence-text')).toHaveText('在线')
      await expect(peer).toHaveText('在线')
      await phone.goto('about:blank')
      await expect(peer).toHaveText('离线')
      await button(page, '账号菜单').click()
      await button(page, '在线状态').click()
      await page.getByRole('dialog', { name: '在线状态' }).getByRole('button', { name: '忙碌' }).click()
      await expect(page.locator('.account-home .presence-badge')).toHaveAttribute('aria-label', '忙碌')
      await expect(button(page, '设置在线状态')).toHaveText('忙碌')
      await button(page, '设置在线状态').click()
      await page.getByRole('dialog', { name: '设置在线状态' }).getByRole('button', { name: '在线', exact: true }).click()
      await expect(button(page, '设置在线状态')).toHaveText('在线')
    } finally {
      await phone.close()
    }
  })
