import { expect, test, type Page } from '@playwright/test'
import { api, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const menu = (page: Page) => page.getByRole('menu', { name: '陈良的成员操作' })

test('group member menu: keyboard, mentions, sender history, private chat and read-only mobile', async ({
  page, browser, request,
}) => {
  const phone = await browser.newPage({ viewport: { width: 360, height: 740 }, hasTouch: true })
  try {
    const admin = await login(page)
    const peer = await login(phone, 'chen')
    const invite = await page.request.post(api + 'admin/invites', { data: { role: '观察员', project: 1 } })
    const viewer = await request.post(api + 'auth/register', {
      data: { login: 'chat-viewer', name: '陆云', password, code: (await invite.json()).code },
    })
    const { member } = await viewer.json()
    const name = '群成员操作验证'
    const room = await page.request.post(api + 'chat/1', {
      headers: { 'X-Sib-Actor': String(admin) }, data: { members: [peer, member], name },
    })
    const { id } = await room.json()
    for (const [client, sender, text] of [
      [phone, peer, '导出功能已修复'], [page, admin, '导出范围呢？'], [phone, peer, '只含当前筛选结果'],
    ] as const) {
      const sent = await client.request.post(api + 'chat/1/' + id + '/messages', {
        headers: { 'X-Sib-Actor': String(sender) }, multipart: { clientId: crypto.randomUUID(), text },
      })
      expect(sent.ok()).toBeTruthy()
    }

    await page.goto('/team#chat')
    await button(page, name).click()
    const editor = page.getByRole('textbox', { name: '输入消息' })
    await editor.fill('请确认')
    await editor.click({ position: { x: 16, y: 10 } })
    expect(await editor.evaluate(() => getSelection()?.focusOffset)).toBe(1)
    await button(page, '会话成员').click()
    const panel = page.getByRole('dialog', { name: '会话成员' })
    const row = panel.getByRole('button', { name: '与陈良私聊' })
    await row.click({ button: 'right' })
    await expect(menu(page).getByRole('menuitem')).toHaveText(['提及成员', '发起私聊', '查看群内发言', '复制姓名'])
    await expect(page.locator('.chat-heading h2')).toHaveText(name)
    await page.keyboard.press('End')
    await expect(menu(page).getByText('复制姓名')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu(page)).toBeHidden()
    await expect(row).toBeFocused()
    await row.press('Shift+F10')
    await menu(page).getByText('提及成员').click()
    await expect(panel).toBeHidden()
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText('请@陈良 确认')
    const timeline = page.getByRole('log')
    const avatar = timeline.getByRole('button', { name: '陈良的成员操作' }).first()
    await avatar.click({ button: 'right' })
    await menu(page).getByText('查看群内发言').click()
    const results = page.locator('.chat-match')
    await expect(results).toHaveCount(2)
    await page.getByLabel('搜索聊天记录').fill('导出')
    await expect(results).toHaveCount(1)
    await expect(results).toContainText('已修复')
    await button(page, '清除发送人筛选').click()
    await expect(results).toHaveCount(2)
    await results.last().click()
    await expect(timeline.locator('[data-target=true]')).toContainText('已修复')
    await timeline.locator('.thread-member-name').first().click({ button: 'right' })
    await menu(page).getByText('提及成员').click()
    await expect(editor).toHaveText('请@陈良 确认@陈良')
    await button(page, '会话成员').click()
    await button(page, '吴丽的更多操作').click()
    await expect(page.getByRole('menuitem')).toHaveText(['查看群内发言', '复制姓名'])
    await panel.getByRole('searchbox').click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await row.click({ button: 'right' })
    await menu(page).getByText('复制姓名').click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('陈良')
    await button(page, '陈良的更多操作').click()
    await menu(page).getByText('发起私聊').click()
    await expect(page.locator('.chat-heading h2')).toHaveText('陈良')
    await expect(button(page, '会话成员')).toHaveCount(0)

    await login(phone, 'chat-viewer')
    await phone.goto('/team#chat')
    await button(phone, '项目群').tap()
    await button(phone, '会话成员').tap()
    await button(phone, '陈良的更多操作').tap()
    await expect(menu(phone).getByRole('menuitem')).toHaveText(['查看群内发言', '复制姓名'])
    await expect(menu(phone)).toBeInViewport({ ratio: 1 })
    await menu(phone).getByText('查看群内发言').tap()
    await expect(phone.locator('.chat-sender-filter')).toContainText('陈良')
  } finally {
    await phone.close()
  }
})
