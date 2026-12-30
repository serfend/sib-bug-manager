import { expect, test, type Page } from '@playwright/test'
import { api, createIssue, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const editor = (page: Page) => page.getByRole('textbox', { name: '输入消息' })
const log = (page: Page) => page.getByRole('log', { name: '聊天记录' })

test('project chat: live private delivery, read receipts, reference, recall and mobile navigation',
  async ({ page, browser }) => {
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    try {
      await Promise.all([login(page), login(phone, 'chen')])
      await Promise.all([page.goto('/'), phone.goto('/')])
      await button(phone, '展开导航').click()
      await button(phone, '即时沟通').click()
      await expect(button(phone, '项目群')).toBeVisible()
      await button(page, '即时沟通').click()
      await button(page, '发起会话').click()
      await page.getByRole('dialog').getByRole('button', { name: '与陈良私聊' }).click()
      await expect(page.locator('.chat-heading h2')).toHaveText('陈良')
      await editor(page).fill('回归前确认一下导出范围')
      await editor(page).press('Enter')
      const contact = button(phone, '吴丽')
      await expect(contact.locator('.chat-room-unread')).toHaveText('1')
      await expect(log(page).locator('.thread-receipt').last()).toHaveText('未读')
      await contact.click()
      await expect(log(phone)).toContainText('回归前确认一下导出范围')
      await expect(log(phone).locator('.chat-sender-role')).toHaveCount(0)
      await expect(log(page).locator('.chat-sender-role')).toHaveCount(0)
      await expect(log(page).locator('.thread-receipt').last()).toHaveText('已读')
      await button(phone, '消息操作').last().click()
      await phone.getByText('引用回复', { exact: true }).click()
      await editor(phone).fill('只导出筛选后的记录')
      await button(phone, '发送消息').click()
      await expect(log(page).locator('.thread-quote').last()).toContainText('回归前确认')
      await button(page, '查找聊天记录').click()
      await page.getByLabel('搜索聊天记录').fill('筛选')
      await page.locator('.chat-match').first().click()
      await expect(log(page).locator('[data-target=true]')).toContainText('只导出筛选后的记录')
      await button(page, '回到最新').click()
      await log(page).locator('[data-mine=true]').last().hover()
      await log(page).locator('[data-mine=true] .thread-actions').last().click()
      await page.getByText('撤回消息', { exact: true }).click()
      await expect(log(phone)).toContainText('原消息已撤回')
      await expect(log(phone)).not.toContainText('回归前确认')
      await button(phone, '返回会话列表').click()
      await expect(contact).toBeVisible()
      await expect(phone.locator('.chat-layout')).toHaveJSProperty('scrollWidth', 390)
    } finally {
      await phone.close()
    }
  })

test('project chat: issue cards, draft isolation and attachment download', async ({ page }) => {
  await login(page)
  const title = '聊天关联的导出缺陷'
  await createIssue(page, title)
  await page.goto('/')
  await button(page, '即时沟通').click()
  await button(page, '项目群').click()
  await editor(page).fill('已附复现日志')
  await button(page, '关联缺陷').click()
  await page.getByLabel('搜索缺陷', { exact: true }).fill(title)
  await page.getByText(title, { exact: true }).first().click()
  await page.locator('.thread-editor input[type=file]').setInputFiles({
    name: 'trace.log', mimeType: 'text/plain', buffer: Buffer.from('regression'),
  })
  await button(page, '发送消息').click()
  await expect(log(page).locator('.thread-issue').last()).toContainText(title)
  await expect(log(page).locator('.thread-message').last().locator('.chat-sender-role')).toHaveText('群主')
  await editor(page).fill('后续跟踪')
  await log(page).locator('.thread-issue').last().click()
  await expect(page.locator('.issue-title')).toHaveText(title)
  await button(page, '发送到会话').click()
  const dialog = page.getByRole('dialog', { name: '发送到会话', exact: true })
  await dialog.getByRole('button', { name: '陈良', exact: true }).click()
  await dialog.getByLabel('附言').fill('请确认复现环境')
  await dialog.getByRole('button', { name: '发送', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await button(page, '关闭').click()
  await expect(editor(page)).toHaveValue('后续跟踪')
  const save = page.waitForEvent('download')
  await log(page).getByText('trace.log', { exact: true }).last().click()
  expect((await save).suggestedFilename()).toBe('trace.log')
  await button(page, '陈良').click()
  await expect(log(page)).toContainText('请确认复现环境')
  await expect(editor(page)).toHaveValue('')
  await button(page, '项目群').click()
  await expect(editor(page)).toHaveValue('后续跟踪')
  await page.reload()
  await expect(page.locator('.chat-index')).toBeVisible()
})

test('group chat: sender tags follow the room owner and distinguish project admins', async ({ page, browser, request }) => {
  const phone = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true })
  try {
    const [admin, creator] = await Promise.all([login(page), login(phone, 'chen')])
    const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
    const join = await request.post(api + 'auth/register', {
      data: { login: 'chat-qa', name: '苏晴', password, code: (await invite.json()).code },
    })
    const { member } = await join.json()
    const name = '客户端发布验收'
    const room = await phone.request.post(api + 'chat/1', {
      headers: { 'X-Sib-Actor': String(creator) }, data: { members: [admin, member], name },
    })
    const { id } = await room.json()
    for (const [client, sender, text] of [
      [phone.request, creator, '请确认验收范围'],
      [page.request, admin, '本次验收包含导出功能'],
      [request, member, '收到，正在回归'],
    ] as const) {
      const sent = await client.post(api + 'chat/1/' + id + '/messages', {
        headers: { 'X-Sib-Actor': String(sender) }, multipart: { clientId: 'check-' + sender, text },
      })
      expect(sent.ok()).toBeTruthy()
    }
    await Promise.all([page.goto('/team#chat'), phone.goto('/team#chat')])
    for (const view of [page, phone]) {
      await button(view, name).click()
      await expect(log(view)).toContainText('收到，正在回归')
      await expect(log(view).locator('.chat-sender-role')).toHaveText(['群主', '管理员'])
      await expect(log(view).locator('[data-mine=true] .chat-sender-role')).toHaveText(view === phone ? '群主' : '管理员')
      expect(await log(view).evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy()
    }
    await button(page, '查找聊天记录').click()
    await page.getByLabel('搜索聊天记录').fill('验收')
    await expect(page.locator('.chat-match .chat-sender-role')).toHaveText(['管理员', '群主'])
  } finally {
    await phone.close()
  }
})
