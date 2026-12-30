import { expect, test, type Page } from '@playwright/test'
import { api, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog', { name: '群聊设置' })

test('group names: private remarks, shared nicknames, search, reload and reset', async ({ page, browser, request }) => {
  const phone = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true })
  try {
    const [admin, peer] = await Promise.all([login(page), login(phone, 'chen')])
    const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
    const join = await request.post(api + 'auth/register', {
      data: { login: 'chat-profile', name: '方凝', password, code: (await invite.json()).code },
    })
    const name = '设备联调小组', remark = '我的重点项目', nickname = '客户端负责人'
    const headers = { 'X-Sib-Actor': String(admin) }
    const room = await page.request.post(api + 'chat/1', { headers, data: { name, members: [peer, (await join.json()).member] } })
    const { id } = await room.json()
    const sent = await page.request.post(api + 'chat/1/' + id + '/messages', {
      headers, multipart: { clientId: 'profile', text: '今天下午确认联调结果' },
    })
    expect(sent.ok()).toBeTruthy()
    await Promise.all([page.goto('/team#chat'), phone.goto('/team#chat')])
    for (const view of [page, phone]) await button(view, name).click()
    const author = phone.locator('.thread-member-name')
    await expect(author).toHaveText('吴丽')
    await button(page, '群聊设置').click()
    await dialog(page).getByLabel('群聊备注').fill(remark)
    await dialog(page).getByLabel('我的群昵称').fill('@不能使用')
    await dialog(page).getByRole('button', { name: '保存' }).click()
    await expect(dialog(page).getByRole('alert')).toContainText('@')
    await expect(page.locator('.chat-heading h2')).toHaveText(name)
    await button(page, '恢复账号姓名').click()
    await expect(dialog(page).getByRole('alert')).toHaveCount(0)
    await expect(dialog(page).getByLabel('群聊备注')).toHaveValue(remark)
    await dialog(page).getByLabel('我的群昵称').fill(nickname)
    await dialog(page).getByRole('button', { name: '保存' }).click()
    await expect(page.locator('.chat-heading h2')).toHaveText(remark)
    await expect(page.locator('.chat-heading small')).toContainText(name)
    await expect(page.locator('.thread-member-name')).toHaveText(nickname)
    await expect(author).toHaveText(nickname)
    await expect(phone.locator('.chat-heading h2')).toHaveText(name)
    await expect(phone.locator('.thread-meta .chat-sender-role')).toHaveText('群主')
    await button(phone, '群聊设置').tap()
    await expect(dialog(phone).getByLabel('群聊备注')).toHaveValue('')
    await expect(dialog(phone).getByLabel('我的群昵称')).toHaveValue('')
    await dialog(phone).getByLabel('我的群昵称').fill('临时昵称')
    await button(phone, '取消').tap()
    await page.reload()
    await button(page, '查找会话').click()
    const find = page.getByRole('dialog', { name: '查找会话' })
    const search = find.getByRole('searchbox')
    for (const term of [remark, name]) {
      await search.fill(term)
      await expect(find.getByRole('button', { name: remark })).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await button(page, remark + '的会话设置').click()
    await page.locator('.popup').getByRole('button', { name: '群聊设置' }).click()
    await expect(dialog(page).getByLabel('我的群昵称')).toHaveValue(nickname)
    await button(page, '恢复原群名').click()
    await button(page, '恢复账号姓名').click()
    await dialog(page).getByRole('button', { name: '保存' }).click()
    await expect(button(page, name)).toBeVisible()
    await expect(author).toHaveText('吴丽')
  } finally {
    await phone.close()
  }
})
