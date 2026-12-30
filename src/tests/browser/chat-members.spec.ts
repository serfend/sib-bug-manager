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
    await expect(menu(page).getByRole('menuitem')).toContainText([
      '提及成员', '发起私聊', '查看群内发言', '复制姓名', '设置群名片', '设为管理员', '禁言', '移出群聊',
    ])
    await expect(page.locator('.chat-heading h2')).toHaveText(name)
    await page.keyboard.press('End')
    await expect(menu(page).getByText('移出群聊')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu(page)).toBeHidden()
    await expect(row).toBeFocused()
    await row.press('Shift+F10')
    await menu(page).getByText('提及成员').click()
    await expect(panel).toBeHidden()
    await expect(editor).toBeFocused()
    await expect(editor).toHaveText('请@陈良 确认')
    await expect(editor.locator('.chat-mention')).toHaveCSS('color', 'rgb(23, 86, 213)')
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
    await expect(page.getByRole('menuitem')).toHaveText(['查看群内发言', '复制姓名', '设置群名片'])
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
    await expect(menu(phone).getByRole('menuitem')).toHaveText(['查看个人主页', '查看群内发言', '复制姓名', '多选'])
    await expect(menu(phone)).toBeInViewport({ ratio: 1 })
    await menu(phone).getByText('多选').tap()
    await expect(phone.getByRole('checkbox', { name: '陈良' })).toBeChecked()
    await expect(button(phone, '复制姓名')).toBeInViewport()
    await expect(button(phone, '提及')).toHaveCount(0)
    await expect(button(phone, '批量管理')).toHaveCount(0)
    await button(phone, '取消多选').tap()
    await button(phone, '陈良的更多操作').tap()
    await menu(phone).getByText('查看群内发言').tap()
    await expect(phone.locator('.chat-sender-filter')).toContainText('陈良')
  } finally {
    await phone.close()
  }
})

test('group multi-select: filtered selection, mentions, permissions and atomic management', async ({
  page, browser, request,
}) => {
  const other = await browser.newPage()
  try {
    const owner = await login(page)
    const peer = await login(other, 'chen')
    const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
    const join = await request.post(api + 'auth/register', {
      data: { login: 'chat-batch', name: '喻琳', password, code: (await invite.json()).code },
    })
    const name = '多选管理验证'
    const headers = { 'X-Sib-Actor': String(owner) }
    const created = await page.request.post(api + 'chat/1', {
      headers, data: { members: [peer, (await join.json()).member], name },
    })
    const room = api + 'chat/1/' + (await created.json()).id
    await page.request.post(room + '/members/' + peer, { headers, data: { kind: 'card', name: '陈良 · 开发' } })
    await page.goto('/team#chat')
    await button(page, name).click()
    await button(page, '会话成员').click()
    const panel = page.getByRole('dialog', { name: '会话成员' })
    const box = (name: string) => panel.getByRole('checkbox', { name, exact: true })
    const search = panel.getByRole('searchbox')
    const row = panel.getByRole('button', { name: '与陈良 · 开发私聊' })
    const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
    await row.click({ button: 'right' })
    await item('多选').click()
    await expect(box('吴丽')).toBeDisabled()
    await expect(box('陈良 · 开发')).toBeChecked()
    await expect(box('全选')).toHaveJSProperty('indeterminate', true)
    await search.fill('喻琳')
    await box('全选搜索结果').check()
    await expect(panel.getByText('已选 2 人')).toBeVisible()
    await search.clear()
    await expect(box('全选')).toBeChecked()
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await button(page, '复制姓名').click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('陈良、喻琳')
    await box('喻琳').click({ button: 'right' })
    await item('提及成员').click()
    const editor = page.getByRole('textbox', { name: '输入消息' })
    await expect(editor.locator('.chat-mention')).toHaveText(['@陈良 · 开发', '@喻琳'])
    await expect(editor).toBeFocused()
    await button(page, '会话成员').click()
    await row.click({ modifiers: ['Control'] })
    await box('喻琳').click({ modifiers: ['Shift'] })
    await expect(box('全选')).toBeChecked()
    await button(page, '清空').click()
    await expect(button(page, '批量管理')).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(row).toBeVisible()

    async function selectAll() {
      await button(page, '多选').click()
      await box('全选').check()
    }
    async function manage(label: string, confirm: string, count = 2, selected = 2) {
      await button(page, '批量管理').click()
      await expect(item(label)).toContainText(count + ' 人')
      await item(label).click()
      const dialog = page.getByRole('dialog', { name: label, exact: true })
      await expect(dialog.getByRole('listitem')).toHaveCount(count)
      if (count < selected) await expect(dialog).toContainText('另有 1 人不适用')
      await dialog.getByRole('button', { name: confirm, exact: true }).click()
      await expect(dialog).toHaveCount(0)
    }
    await selectAll()
    await manage('设为管理员', '确认设置')
    await expect(panel.getByText('管理员', { exact: true })).toHaveCount(2)
    await selectAll()
    await manage('取消管理员', '确认取消')
    await row.click({ modifiers: ['Control'] })
    await manage('禁言', '确认禁言', 1, 1)
    await selectAll()
    await manage('禁言', '确认禁言', 1)
    await expect(panel.getByText('已禁言')).toHaveCount(2)
    await selectAll()
    await manage('解除禁言', '确认解除')
    await expect(panel.getByText('已禁言')).toHaveCount(0)
    await selectAll()
    await button(page, '批量管理').click()
    await item('设置群名片').click()
    const cards = page.getByRole('dialog', { name: '设置群名片' })
    const peerCard = cards.getByRole('textbox', { name: '陈良的群名片' })
    await expect(peerCard).toHaveValue('陈良 · 开发')
    await expect(cards.getByRole('button', { name: '保存' })).toBeDisabled()
    await peerCard.fill('前端联调')
    await cards.getByRole('textbox', { name: '喻琳的群名片' }).fill('验收负责人')
    await cards.getByRole('button', { name: '保存' }).click()
    await expect(panel).toContainText('前端联调')
    await expect(panel).toContainText('验收负责人')
    await selectAll()
    await manage('移出群聊', '取消')
    await expect(box('全选')).toBeChecked()
    await manage('移出群聊', '确认移出')
    await expect(panel.locator('.chat-member-row')).toHaveCount(1)
  } finally {
    await other.close()
  }
})

test('group management: cards, blue mentions, admin changes, silence, remove and invite back', async ({
  page, browser, request,
}) => {
  const other = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  try {
    const admin = await login(page)
    const peer = await login(other, 'chen')
    const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
    const join = await request.post(api + 'auth/register', {
      data: { login: 'chat-moderator', name: '施雯', password, code: (await invite.json()).code },
    })
    const name = '成员管理验证'
    const room = await page.request.post(api + 'chat/1', {
      headers: { 'X-Sib-Actor': String(admin) }, data: { members: [peer, (await join.json()).member], name },
    })
    expect(room.ok()).toBeTruthy()
    for (const client of [page, other]) {
      await client.goto('/team#chat')
      await button(client, name).click()
    }
    await button(page, '会话成员').click()
    const panel = page.getByRole('dialog', { name: '会话成员' })
    const row = panel.locator('.chat-member-row').filter({ hasText: '陈良' })
    async function action(label: string, confirm?: string) {
      await row.locator('.chat-person').click({ button: 'right' })
      await page.getByRole('menuitem', { name: label, exact: true }).click()
      if (confirm) {
        const dialog = page.getByRole('dialog', { name: label, exact: true })
        await dialog.getByRole('button', { name: confirm, exact: true }).click()
        await expect(dialog).toHaveCount(0)
      }
    }
    await action('设置群名片')
    const card = page.getByRole('dialog', { name: '设置群名片' })
    await card.getByRole('textbox').fill('前端负责人')
    await card.getByRole('button', { name: '保存' }).click()
    await expect(row).toContainText('前端负责人')
    await action('设为管理员', '确认设置')
    await expect(row).toContainText('管理员')
    await action('取消管理员', '确认取消')
    await expect(row).not.toContainText('管理员')
    await action('提及成员')
    const editor = page.getByRole('textbox', { name: '输入消息' })
    await expect(editor.locator('.chat-mention')).toHaveText('@前端负责人')
    await page.keyboard.insertText('请确认 @施雯 邮件 test@施雯.com')
    await button(page, '发送消息').click()
    for (const client of [page, other]) {
      const marks = client.getByRole('log').locator('.chat-mention')
      await expect(marks).toHaveText(['@前端负责人', '@施雯'])
      await expect(marks.first()).toHaveCSS('color', 'rgb(23, 86, 213)')
    }
    await button(page, '会话成员').click()
    await action('禁言', '确认禁言')
    await expect(row).toContainText('已禁言')
    await expect(other.getByText(/你已被禁言/)).toBeVisible()
    await action('解除禁言', '确认解除')
    await expect(other.getByRole('textbox', { name: '输入消息' })).toBeVisible()
    await action('移出群聊', '取消')
    await expect(row).toHaveCount(1)
    await action('移出群聊', '确认移出')
    await expect(row).toHaveCount(0)
    await expect(other.locator('.chat-heading')).toHaveCount(0)
    await expect(button(other, name)).toHaveCount(0)
    await panel.getByRole('button', { name: '邀请成员' }).click()
    await page.getByRole('checkbox', { name: '陈良', exact: true }).check()
    await button(page, '确认邀请').click()
    await expect(button(other, name)).toBeVisible()
    await expect(row).not.toContainText('前端负责人')
  } finally {
    await other.close()
  }
})
