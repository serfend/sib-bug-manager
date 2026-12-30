import { expect, test, type Page } from '@playwright/test'
import { api, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('recent chats: right-click, hide, restore and delete with optional private history clearing',
  async ({ page, browser, request }, info) => {
    const phone = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true })
    try {
      const admin = await login(phone)
      const invite = await phone.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
      const join = await page.request.post(api + 'auth/register', {
        data: { login: 'chat-inbox', name: '周晴', password, code: (await invite.json()).code },
      })
      const { member } = await join.json()
      const headers = { 'X-Sib-Actor': String(admin) }
      const create = async (members: number[], name?: string) => {
        const response = await phone.request.post(api + 'chat/1', { headers, data: { members, name } })
        expect(response.ok()).toBeTruthy()
        return (await response.json()).id
      }
      const send = async (id: string, text: string, clientId: string) => {
        const response = await phone.request.post(api + 'chat/1/' + id + '/messages', {
          headers, multipart: { clientId, text },
        })
        expect(response.ok()).toBeTruthy()
      }
      const peer = await request.post(api + 'auth/login', { data: { login: 'chen', password } })
      const groupName = '版本验收组'
      const directId = await create([member])
      const groupId = await create([member, (await peer.json()).member], groupName)
      const original = '明天上午十点一起确认验收结果。'
      await send(directId, original, 'first')
      await send(groupId, '测试报告已更新，请大家查收。', 'group')
      await page.goto('/team#chat')
      const list = page.locator('.chat-index')
      const direct = list.getByRole('button', { name: '吴丽', exact: true })
      const group = list.getByRole('button', { name: groupName, exact: true })
      const log = page.getByRole('log', { name: '聊天记录' })
      const dialog = page.getByRole('dialog', { name: '删除会话' })
      const clear = dialog.getByRole('checkbox', { name: '同时删除聊天记录' })
      const menu = async () => direct.click({ button: 'right', position: { x: 80, y: 32 } })
      const find = async () => {
        await button(page, '查找会话').click()
        const search = page.getByRole('dialog', { name: '查找会话' })
        await search.getByRole('searchbox').fill('吴丽')
        await search.getByRole('button', { name: '吴丽', exact: true }).click()
      }
      await group.click()
      await expect(button(page, '最近沟通')).toHaveAttribute('aria-pressed', 'true')
      await expect(list.getByRole('searchbox')).toHaveCount(0)
      await expect(list.getByRole('group', { name: '会话筛选' })).toHaveCount(0)
      await expect(list.locator('.chat-person')).toHaveCount(0)
      await menu()
      await expect(page.locator('.chat-heading h2')).toHaveText(groupName)
      await expect(button(page, '隐藏会话')).toBeVisible()
      const box = (await list.boundingBox())!
      await page.screenshot({ clip: { ...box, height: 490 }, path: info.outputPath('recent-menu.png'), animations: 'disabled' })
      await button(page, '置顶会话').click()
      await expect(list.locator('.chat-room-open').first()).toHaveAccessibleName('吴丽')
      await direct.press('Shift+F10')
      await button(page, '消息免打扰').click()
      await expect(direct).toHaveAccessibleDescription(/已置顶，已免打扰/)
      await menu()
      await button(page, '隐藏会话').click()
      await expect(direct).toHaveCount(0)
      await page.reload()
      await expect(group).toBeVisible()
      await expect(direct).toHaveCount(0)
      await find()
      await expect(log).toContainText(original)
      await expect(direct).toHaveAccessibleDescription(/已置顶，已免打扰/)
      await menu()
      await button(page, '取消免打扰').click()
      await expect(direct).not.toHaveAccessibleDescription(/已免打扰/)
      await menu()
      await button(page, '删除会话').click()
      await expect(clear).not.toBeChecked()
      await clear.check()
      await button(page, '取消').click()
      await expect(log).toContainText(original)
      await menu()
      await button(page, '删除会话').click()
      await expect(clear).not.toBeChecked()
      await button(page, '确认删除').click()
      await expect(direct).toHaveCount(0)
      await expect(log).toHaveCount(0)
      await find()
      await expect(log).toContainText(original)
      await expect(direct).not.toHaveAccessibleDescription(/已置顶/)
      await button(page, '消息操作').last().click()
      await button(page, '引用回复').click()
      const editor = page.getByRole('textbox', { name: '输入消息' })
      await editor.fill('未发送的草稿')
      await expect(button(page, '取消引用')).toBeVisible()
      await menu()
      await button(page, '删除会话').click()
      await clear.check()
      await dialog.screenshot({ path: info.outputPath('delete-history.png'), animations: 'disabled' })
      await button(page, '确认删除').click()
      await expect(direct).toHaveCount(0)
      await send(directId, '下一轮验收已排期。', 'second')
      await expect(direct.locator('.chat-room-unread')).toHaveText('1')
      await direct.click()
      await expect(log).toContainText('下一轮验收已排期。')
      await expect(log).not.toContainText(original)
      await expect(editor).toContainText('未发送的草稿')
      await expect(button(page, '取消引用')).toHaveCount(0)
      await phone.goto('/team#chat')
      await button(phone, '周晴').tap()
      await expect(phone.getByRole('log')).toContainText(original)
      await button(phone, '返回会话列表').tap()
      await button(phone, groupName + '的会话设置').tap()
      await button(phone, '删除会话').tap()
      await expect(phone.getByRole('checkbox', { name: '同时删除聊天记录' })).not.toBeChecked()
      await button(phone, '取消').tap()
      await expect(button(phone, groupName)).toBeVisible()
      await expect(phone.locator('.chat-layout')).toHaveJSProperty('scrollWidth', 320)
    } finally {
      await phone.close()
    }
  })
