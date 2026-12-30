import { test, expect, type Page } from '@playwright/test'
import { api, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const row = (page: Page, text: string) => page.locator('.thread-row').filter({ hasText: text })
const bar = (page: Page) => page.getByRole('group', { name: '消息多选' })

test('chat: reforwarding keeps nested records, notes, attachments and back navigation', async ({ page, browser }, info) => {
  const phone = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true })
  try {
    const owner = await login(page)
    const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
    const joined = await phone.request.post(api + 'auth/register', {
      data: { login: 'nested-user', name: '周悦', password, code: (await invite.json()).code },
    })
    const { member } = await joined.json()
    const headers = { 'X-Sib-Actor': String(owner) }
    const room = await page.request.post(api + 'chat/1', { headers, data: { members: [member] } })
    const { id } = await room.json()
    const path = api + 'chat/1/' + id
    async function send(view: Page, text: string, file = false) {
      const response = await view.request.post(path + '/messages', {
        headers: { 'X-Sib-Actor': String(view === page ? owner : member) },
        multipart: { clientId: crypto.randomUUID(), text, ...(file && {
          attachment: { name: '回归结果.txt', mimeType: 'text/plain', buffer: Buffer.from('OK') }, offset: String(text.length),
        }) },
      })
      expect(response.ok()).toBeTruthy()
      return (await response.json()).id
    }
    async function forward(ids: number[], text: string) {
      const response = await page.request.post(path + '/forward', {
        headers, data: { source: id, ids, clientId: crypto.randomUUID(), text },
      })
      expect(response.ok()).toBeTruthy()
      return (await response.json()).id
    }
    const first = await send(page, '断网重连后，离线消息还能同步吗？')
    const second = await send(phone, '已验证，消息完整，顺序也正确。', true)
    const inner = await forward([first, second], '离线同步验证')
    const follow = await send(phone, '弱网场景也已通过。')
    await forward([inner, follow], '移动端回归结论')
    const extra = '验收通过，可以安排发布。'
    await send(phone, extra)
    await phone.goto('/team#chat')
    await button(phone, '吴丽').click()
    await row(phone, '移动端回归结论').getByRole('button', { name: '消息操作' }).click()
    await button(phone, '多选').click()
    await row(phone, extra).getByRole('checkbox').click()
    await button(phone, '合并转发').click()
    const modal = phone.getByRole('dialog', { name: '合并转发' })
    await modal.getByRole('button', { name: '吴丽', exact: true }).click()
    await modal.getByLabel('附言').fill('发布验收汇总')
    await modal.getByRole('button', { name: '发送', exact: true }).click()
    await expect(modal).toHaveCount(0)
    await page.goto('/team#chat')
    await button(page, '周悦').click()
    for (const view of [page, phone]) {
      await row(view, '发布验收汇总').locator('.forward-record').click()
      const dialog = view.getByRole('dialog')
      const items = dialog.locator('article')
      const card = dialog.locator('.forward-record')
      const back = dialog.getByRole('button', { name: '返回上一级' })
      await expect(items).toContainText(['移动端回归结论', extra])
      await expect(back).toHaveCount(0)
      if (view === page) await dialog.screenshot({ path: info.outputPath('nested-outer.png'), animations: 'disabled' })
      await card.click()
      await expect(dialog.locator('h2')).toContainText('第 2 层')
      await expect(items).toContainText(['离线同步验证', '弱网场景也已通过。'])
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy()
      if (view === phone) await dialog.screenshot({ path: info.outputPath('nested-middle.png'), animations: 'disabled' })
      await card.click()
      await expect(dialog.locator('h2')).toContainText('第 3 层')
      await expect(card).toHaveCount(0)
      await expect(items).toContainText(['断网重连后', '消息完整'])
      if (view === phone) {
        await dialog.screenshot({ path: info.outputPath('nested-inner.png'), animations: 'disabled' })
        const download = phone.waitForEvent('download')
        await dialog.getByText('回归结果.txt').click()
        expect((await download).suggestedFilename()).toBe('回归结果.txt')
      }
      await back.click()
      await expect(card).toBeFocused()
      await expect(items).toContainText(['离线同步验证', '弱网场景也已通过。'])
      await back.click()
      await expect(card).toBeFocused()
      await expect(items).toContainText(['移动端回归结论', extra])
      await expect(back).toHaveCount(0)
      await dialog.getByRole('button', { name: '关闭' }).click()
    }
  } finally {
    await phone.close()
  }
})

test('chat: box selection, merged forwarding, partial eligibility and private mobile batch deletion',
  async ({ page, browser }, info) => {
    test.setTimeout(60000)
    const phone = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true })
    try {
      const owner = await login(page)
      const invite = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
      const joined = await phone.request.post(api + 'auth/register', {
        data: { login: 'batch-user', name: '刘璐', password, code: (await invite.json()).code },
      })
      const { member } = await joined.json()
      const first = '发布前先核对离线同步的验收范围。'
      const middle = '弱网回归已通过，附上测试结果。'
      const third = '收到，我来更新发布清单。'
      const last = '明天上午十点同步进度。'
      const entries = [
        [page, owner, first], [phone, member, middle], [page, owner, third], [phone, member, last],
      ] as const
      for (const [view, sender, text] of entries) {
        const send = await view.request.post(api + 'chat/1/project/messages', {
          headers: { 'X-Sib-Actor': String(sender) },
          multipart: { clientId: 'batch-' + entries.findIndex(item => item[2] === text), text,
            ...(text === middle && { attachment: { name: '验收结果.txt', mimeType: 'text/plain', buffer: Buffer.from('OK') },
              offset: String(text.length) }) },
        })
        expect(send.ok()).toBeTruthy()
      }
      await page.goto('/team#chat')
      await button(page, '项目群').click()
      await expect(row(page, last)).toBeVisible()
      const draft = page.getByRole('textbox', { name: '输入消息' })
      await draft.fill('未发出的草稿')
      async function select() {
        const a = (await row(page, first).boundingBox())!
        const b = (await row(page, third).boundingBox())!
        await page.mouse.move(a.x + 12, a.y + 6)
        await page.mouse.down()
        await page.mouse.move(b.x + b.width - 15, b.y + b.height - 8, { steps: 12 })
        await expect(page.locator('.message-marquee')).toBeVisible()
        await page.mouse.up()
        await expect(bar(page)).toContainText('已选 3 条')
      }
      await select()
      await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(3)
      await expect(draft).toBeHidden()
      await page.mouse.move(1, 1)
      await page.locator('.chat-content').screenshot({ path: info.outputPath('selection.png'), animations: 'disabled' })
      await button(page, '合并转发').click()
      const forward = page.getByRole('dialog', { name: '合并转发' })
      await forward.getByRole('button', { name: '刘璐', exact: true }).click()
      await forward.getByLabel('附言').fill('离线同步验收结论')
      await forward.screenshot({ path: info.outputPath('forward.png'), animations: 'disabled' })
      await forward.getByRole('button', { name: '发送', exact: true }).click()
      await expect(forward).toHaveCount(0)
      await expect(draft).toHaveText('未发出的草稿')
      await phone.goto('/team#chat')
      await button(phone, '吴丽').click()
      await expect(phone.locator('.thread-row')).toHaveCount(1)
      await phone.locator('.chat-content').screenshot({ path: info.outputPath('card.png'), animations: 'disabled' })
      await button(phone, '查看合并聊天记录，3 条消息').click()
      const record = phone.getByRole('dialog', { name: '聊天记录 · 3 条' })
      await expect(record.locator('article')).toHaveCount(3)
      await expect(record.locator('article')).toContainText([first, middle, third])
      await expect(record).not.toContainText(last)
      await record.screenshot({ path: info.outputPath('record.png'), animations: 'disabled' })
      const download = phone.waitForEvent('download')
      await record.getByText('验收结果.txt').click()
      expect((await download).suggestedFilename()).toBe('验收结果.txt')
      await record.getByRole('button', { name: '关闭' }).click()
      await button(phone, '返回会话列表').click()
      await button(phone, '项目群').click()
      await select()
      await button(page, '批量撤回').click()
      const recall = page.getByRole('dialog', { name: '批量撤回消息' })
      await expect(recall).toContainText('其余 1 条消息将保留')
      await recall.getByText('确认撤回').click()
      await expect(phone.locator('.thread-notice')).toHaveCount(2)
      await row(phone, middle).getByRole('button', { name: '消息操作' }).click()
      await button(phone, '多选').click()
      await row(phone, last).getByRole('checkbox').click()
      await expect(bar(phone)).toContainText('已选 2 条')
      await expect(phone.locator('.chat-layout')).toHaveJSProperty('scrollWidth', 375)
      await phone.locator('.chat-content').screenshot({ path: info.outputPath('mobile.png'), animations: 'disabled' })
      await button(phone, '批量删除').click()
      await button(phone, '确认删除').click()
      await expect(row(phone, middle)).toHaveCount(0)
      await expect(row(phone, last)).toHaveCount(0)
      await expect(row(page, last)).toBeVisible()
      await expect(row(page, middle)).toBeVisible()
      await row(page, last).getByRole('button', { name: '消息操作' }).click()
      await button(page, '多选').click()
      await page.keyboard.press('Escape')
      await expect(bar(page)).toHaveCount(0)
      await expect(draft).toHaveText('未发出的草稿')
    } finally {
      await phone.close()
    }
  })
