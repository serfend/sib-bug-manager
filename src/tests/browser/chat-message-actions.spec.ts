import { expect, test, type Page } from '@playwright/test'
import { api, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const row = (page: Page, text: string) => page.locator('.thread-row').filter({ hasText: text })
const actions = (page: Page, text: string) => row(page, text).getByRole('button', { name: '消息操作' }).click()

test('group message marks sync, support completion and search, and respect private deletion and recall',
  async ({ page, browser, request }, info) => {
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    try {
      const owner = await login(page)
      const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
      const join = await phone.request.post(api + 'auth/register', {
        data: { login: 'chat-marks', name: '许宁', password, code: (await invite.json()).code },
      })
      const { member } = await join.json()
      const peer = await request.post(api + 'auth/login', { data: { login: 'chen', password } })
      const name = '移动端发布验收'
      const create = await page.request.post(api + 'chat/1', {
        headers: { 'X-Sib-Actor': String(owner) }, data: { members: [member, (await peer.json()).member], name },
      })
      const { id } = await create.json()
      const plan = '本轮验收范围：登录、离线同步和报表导出。'
      const task = '请在发布前补测弱网下的离线同步。'
      const note = '回归报告已更新，导出用例全部通过。'
      for (const [client, actor, text, clientId] of [
        [page.request, owner, plan, 'plan'], [phone.request, member, note, 'note'], [page.request, owner, task, 'task'],
      ] as const) {
        const sent = await client.post(api + 'chat/1/' + id + '/messages', {
          headers: { 'X-Sib-Actor': String(actor) }, multipart: { clientId, text },
        })
        expect(sent.ok()).toBeTruthy()
      }
      for (const view of [page, phone]) {
        await view.goto('/team#chat')
        await button(view, name).click()
        await expect(row(view, task)).toBeVisible()
      }
      await actions(page, plan)
      await button(page, '设为精华消息').click()
      await expect(row(phone, plan)).toContainText('精华')
      await actions(phone, task)
      await expect(button(phone, '撤回消息')).toHaveCount(0)
      await button(phone, '设为待办消息').click()
      await expect(row(page, task)).toContainText('待办')
      await actions(page, task)
      await expect(button(page, '撤回消息')).toBeVisible()
      await page.locator('.chat-content').screenshot({ path: info.outputPath('actions.png'), animations: 'disabled' })
      await button(page, '设为精华消息').click()
      await expect(row(phone, task)).toContainText('精华')
      await expect(row(phone, task)).toContainText('待办')
      await expect(phone.locator('.chat-layout')).toHaveJSProperty('scrollWidth', 390)
      await phone.locator('.chat-layout').screenshot({ path: info.outputPath('phone.png'), animations: 'disabled' })
      await button(page, '查找聊天记录').click()
      const tabs = page.getByRole('group', { name: '群消息分类' })
      await tabs.getByText('精华').click()
      const results = page.locator('.chat-match')
      await expect(results).toHaveCount(2)
      await page.locator('.chat-columns').screenshot({ path: info.outputPath('featured.png'), animations: 'disabled' })
      await tabs.getByText('待办').click()
      await expect(results).toHaveCount(1)
      await button(phone, '完成待办').click()
      await expect(results).toHaveCount(0)
      await tabs.getByText('已完成').click()
      await expect(results).toContainText(task)
      await results.click()
      await expect(page.locator('.thread-row[data-target=true]')).toContainText(task)
      await button(page, '重新打开待办').click()
      await expect(row(phone, task)).toContainText('待办')
      await button(page, '回到最新').click()
      await actions(phone, task)
      await button(phone, '删除消息').click()
      const dialog = phone.getByRole('dialog', { name: '删除消息' })
      await expect(dialog).toContainText('其他成员的记录不受影响')
      await dialog.screenshot({ path: info.outputPath('delete.png'), animations: 'disabled' })
      await dialog.getByText('确认删除').click()
      await expect(row(phone, task)).toHaveCount(0)
      await expect(row(page, task)).toContainText('待办')
      await phone.reload()
      await expect(button(phone, name).or(row(phone, note))).toBeVisible()
      if (await button(phone, name).isVisible()) await button(phone, name).click()
      await expect(row(phone, note)).toBeVisible()
      await expect(row(phone, task)).toHaveCount(0)
      await actions(page, plan)
      await button(page, '撤回消息').click()
      await expect(row(phone, plan)).toHaveCount(0)
      await expect(phone.getByRole('log')).toContainText('撤回了一条消息')
      await actions(page, task)
      await button(page, '取消精华').click()
      await expect(row(page, task)).not.toContainText('精华')
      await actions(page, task)
      await button(page, '取消待办').click()
      await expect(row(page, task)).not.toContainText('待办')
    } finally {
      await phone.close()
    }
  })

test('deleting a private message clears the quote but keeps the draft', async ({ page, request }) => {
  const owner = await login(page)
  const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
  const join = await request.post(api + 'auth/register', {
    data: { login: 'chat-quote', name: '林曼', password, code: (await invite.json()).code },
  })
  const { member } = await join.json()
  const headers = { 'X-Sib-Actor': String(owner) }
  const room = await page.request.post(api + 'chat/1', { headers, data: { members: [member] } })
  const messages = api + 'chat/1/' + (await room.json()).id + '/messages'
  const text = '请核对本周数据'
  await page.request.post(messages, { headers, multipart: { clientId: 'quote', text } })
  await page.goto('/team#chat')
  await button(page, '林曼').click()
  await actions(page, text)
  await expect(button(page, '设为精华消息')).toHaveCount(0)
  await expect(button(page, '设为待办消息')).toHaveCount(0)
  await button(page, '引用回复').click()
  const editor = page.getByRole('textbox', { name: '输入消息' })
  await editor.fill('核对后发给我')
  await actions(page, text)
  await button(page, '删除消息').click()
  await button(page, '确认删除').click()
  await expect(row(page, text)).toHaveCount(0)
  await expect(button(page, '取消引用')).toHaveCount(0)
  await expect(editor).toHaveText('核对后发给我')
  await button(page, '发送消息').click()
  await expect(row(page, '核对后发给我')).toBeVisible()
  await expect(page.locator('.thread-quote')).toHaveCount(0)
})
