import { expect, test, type Locator, type Page } from '@playwright/test'
import { api, createIssue, login, password } from './account'
import { png } from '../fixtures/attachment-png.mjs'

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true })
const menu = (page: Page) => page.getByRole('dialog', { name: '更多功能' })
const input = (page: Page) => page.getByRole('textbox', { name: '输入消息' })

async function pick(page: Page, tool: string) {
  await button(page.locator('.thread-tools'), '更多功能').click()
  await button(menu(page), tool).click()
}

test('composer cards: prepare, restore, send, open profile and group on a phone', async ({ browser, page, request }, info) => {
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  try {
    const admin = await login(page)
    const peer = await login(phone, 'chen')
    const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
    const join = await request.post(api + 'auth/register', {
      data: { login: 'chat-shared-card', name: '林知夏', password, code: (await invite.json()).code },
    })
    const { member } = await join.json()
    const headers = { 'X-Sib-Actor': String(admin) }
    const groupName = '客户端版本联调'
    const group = await page.request.post(api + 'chat/1', { headers, data: { name: groupName, members: [peer, member] } })
    const groupId = (await group.json()).id
    await page.request.post(api + 'chat/1/' + groupId + '/profile', { headers, data: { remark: '内部别名' } })
    const inviteFriend = await page.request.post(api + 'chat/1/friends', { headers, data: { kind: 'request', member } })
    const { token } = (await inviteFriend.json()).find((f: { member: number }) => f.member === member)
    const accepted = await request.post(api + 'chat/1/friends', {
      headers: { 'X-Sib-Actor': String(member) }, data: { kind: 'accept', member: admin, token },
    })
    expect(accepted.ok()).toBeTruthy()
    const direct = await page.request.post(api + 'chat/1', { headers, data: { members: [peer] } })
    const path = api + 'chat/1/' + (await direct.json()).id + '/messages'
    await phone.request.post(path, { headers: { 'X-Sib-Actor': String(peer) },
      multipart: { clientId: 'ask-cards', text: '新版客户端的回归测试找谁对接？' } })
    await page.goto('/team#chat')
    await button(page, '陈良').click()
    await pick(page, '好友名片')
    await expect(menu(page).getByLabel('搜索好友')).toBeFocused()
    await expect(menu(page)).not.toContainText('陈良')
    await menu(page).getByText('林知夏').click()
    await expect(page.locator('.share-preview')).toContainText('林知夏')
    await input(page).fill('知夏负责这次回归，我把联调群也发给你。')
    await page.reload()
    await button(page, '陈良').click()
    await expect(page.locator('.share-preview')).toContainText('林知夏')
    await button(page, '发送消息').click()
    await expect(page.locator('.share-card').last()).toContainText('好友名片')
    await pick(page, '群聊名片')
    await menu(page).getByLabel('搜索群聊').fill('内部别名')
    await menu(page).getByText(groupName).click()
    await button(page, '发送消息').click()
    await expect(page.locator('.share-card').last()).toContainText(groupName)
    await expect(page.locator('.share-card strong').last()).toHaveText(groupName)
    expect(await page.locator('.share-card strong').last().evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy()
    await page.mouse.move(2, 2)
    await button(page.locator('.thread-tools'), '更多功能').click()
    await expect(menu(page)).toBeVisible()
    await page.mouse.move(2, 2)
    await page.locator('.chat-layout').screenshot({ path: info.outputPath('menu.png'), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await phone.goto('/team#chat')
    await button(phone, '吴丽').tap()
    await expect(phone.locator('.share-card').last()).toContainText(groupName)
    await expect(phone.getByRole('log')).not.toContainText('内部别名')
    await phone.screenshot({ path: info.outputPath('mobile.png'), animations: 'disabled' })
    await phone.locator('.share-card[data-kind="friend"]').last().tap()
    await expect(phone.getByRole('dialog', { name: '个人主页' })).toContainText('林知夏')
    await button(phone, '取消').tap()
    await phone.locator('.share-card[data-kind="group"]').last().tap()
    await expect(phone.locator('.chat-heading h2')).toHaveText(groupName)
    await phone.setViewportSize({ width: 320, height: 740 })
    await pick(phone, '联系人名片')
    await phone.screenshot({ path: info.outputPath('picker.png'), animations: 'disabled' })
    await menu(phone).getByLabel('搜索联系人').fill('吴丽')
    await menu(phone).getByText('吴丽').tap()
    await button(phone, '取消分享名片').tap()
    await expect(button(phone, '发送消息')).toBeDisabled()
    await pick(phone, '联系人名片')
    await menu(phone).getByLabel('搜索联系人').fill('吴丽')
    await menu(phone).getByLabel('搜索联系人').press('Enter')
    await button(phone, '发送消息').tap()
    await expect(phone.locator('.share-card').last()).toContainText('联系人名片')
    await phone.screenshot({ path: info.outputPath('contact.png'), animations: 'disabled' })
    for (const selector of ['.thread-pane', '.thread-tools', '.thread-list', '.share-card']) {
      expect(await phone.locator(selector).last().evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy()
    }
  } finally {
    await phone.close()
  }
})

test('composer plus: links, media, page and issue reuse the same draft', async ({ page }) => {
  await login(page)
  const title = '分享菜单中的关联缺陷'
  await createIssue(page, title)
  await page.goto('/team#chat')
  await button(page, '项目群').click()
  await input(page).fill('联调文档 [一]')
  await input(page).press('Control+a')
  await pick(page, '链接')
  await expect(menu(page).getByLabel('显示文字')).toHaveValue('联调文档 [一]')
  await menu(page).getByLabel('链接地址').fill('javascript:alert(1)')
  await button(menu(page), '插入链接').click()
  await expect(menu(page).getByRole('alert')).toBeVisible()
  await menu(page).getByLabel('链接地址').fill('https://example.com/review')
  await button(menu(page), '插入链接').click()
  await expect(input(page)).toHaveText('[联调文档 \\[一\\]](https://example.com/review)')
  await pick(page, '分享界面')
  await button(menu(page), '返回更多功能').click()
  await button(menu(page), '关联缺陷').click()
  await menu(page).getByLabel('搜索缺陷').fill(title)
  await menu(page).getByText(title).click()
  await pick(page, '分享界面')
  await button(menu(page), '项目概览').click()
  const choose = page.waitForEvent('filechooser')
  await pick(page, '图片')
  await (await choose).setFiles({ name: '联调.png', mimeType: 'image/png', buffer: png })
  const upload = page.waitForEvent('filechooser')
  await pick(page, '附件')
  await (await upload).setFiles({ name: 'trace.log', mimeType: 'text/plain', buffer: Buffer.from('trace') })
  await button(page, '发送消息').click()
  const last = page.getByRole('log').locator('.thread-bubble').last()
  await expect(last.locator('.thread-issue')).toContainText(title)
  await expect(last.getByRole('link', { name: '联调文档 [一]' })).toHaveAttribute('href', 'https://example.com/review')
  await expect(last.locator('.thread-file')).toContainText('trace.log')
  await expect(last.getByAltText('联调.png')).toBeVisible()
  await expect(last.locator('.chat-page-card')).toContainText('项目概览')
})
