import { expect, test, type Page } from '@playwright/test'
import { png } from '../fixtures/attachment-png.mjs'
import { login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const editor = (page: Page) => page.getByRole('textbox', { name: '输入消息' })
const last = (page: Page) => page.getByRole('log').locator('.thread-bubble').last()

test.beforeEach(async ({ page }) => {
  await login(page)
  await page.goto('/team#chat')
  await button(page, '项目群').click()
})

test('inline attachments: insertion, undo, Markdown preview and delivery retain mixed order', async ({ page }) => {
  const input = editor(page)
  await input.fill('复测结果')
  await input.press('Control+a')
  await button(page, 'Markdown 格式').click()
  await button(page, '加粗').click()
  await expect(input).toHaveText('**复测结果**')
  await input.press('End')
  await input.press('Shift+Enter')
  await page.keyboard.insertText('详见。')
  await input.press('ArrowLeft')
  const chooser = page.waitForEvent('filechooser')
  await button(page, '添加附件').click()
  await (await chooser).setFiles([
    { name: 'before.log', mimeType: 'text/plain', buffer: Buffer.from('before') },
    { name: '复测图.png', mimeType: 'image/png', buffer: png },
    { name: 'after.csv', mimeType: 'text/csv', buffer: Buffer.from('result,ok') },
  ])
  await expect(input.locator('.thread-draft-file')).toHaveCount(2)
  await button(page, '移除附件').first().click()
  await expect(input.locator('.thread-draft-file')).toHaveCount(1)
  await input.press('Control+z')
  await button(page, '预览排版').click()
  const preview = page.getByRole('region', { name: '消息预览' })
  await expect(preview.locator('strong')).toHaveText('复测结果')
  await expect(preview.locator('.thread-draft-file')).toHaveCount(2)
  await button(page, '继续编辑').click()
  await input.press('Enter')
  const message = last(page)
  const media = message.locator('.thread-file, .thread-image')
  await expect(media).toHaveCount(3)
  await page.reload()
  await button(page, '项目群').click()
  await expect(message.locator('.thread-markdown p > strong')).toHaveText('复测结果')
  await expect(media.nth(0)).toContainText('before.log')
  await expect(media.nth(1).getByAltText('复测图.png')).toBeVisible()
  await expect(media.nth(2)).toContainText('after.csv')
  expect(await media.first().evaluate((el) => el.previousSibling?.textContent)).toBe('详见')
  expect(await media.last().evaluate((el) => el.nextSibling?.textContent)).toBe('。')
  const download = page.waitForEvent('download')
  await media.last().click()
  expect((await download).suggestedFilename()).toBe('after.csv')
})

test('Markdown: lists, code and links render, HTML and remote images stay inert', async ({ page }) => {
  const input = editor(page)
  await input.click()
  await input.evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', [
      '## 回归计划', '- **通过**', '- `export`', '', '> 备注', '',
      '```js', 'const ok = true', '```', '', '[说明](https://example.com/doc)',
      '![外部图片](https://example.com/pixel)', '[无效](javascript:alert(1))',
      '<img src="bad" onerror="alert(1)">',
    ].join('\n'))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await input.press('Enter')
  const body = last(page).locator('.thread-markdown')
  await expect(body.getByRole('heading')).toHaveText('回归计划')
  await expect(body.locator('li')).toHaveCount(2)
  await expect(body.locator('blockquote')).toHaveText('备注')
  await expect(body.locator('pre code')).toHaveText('const ok = true')
  await expect(body.getByRole('link', { name: '说明' })).toHaveAttribute('href', 'https://example.com/doc')
  await expect(body.locator('img, script, a[href^="javascript:"]')).toHaveCount(0)
  await expect(body).toContainText('<img src="bad"')
})

test('page cards: select in composer, open, share back and visit from the recipient phone', async ({ page, browser }) => {
  const phone = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true })
  try {
    await login(phone, 'chen')
    await button(page, '分享界面').click()
    await page.getByLabel('搜索项目界面').fill('项目概览')
    await page.locator('.member-options').getByRole('button', { name: '项目概览' }).click()
    await button(page, '发送消息').click()
    await button(page, '打开界面：项目概览').last().click()
    await expect(page.locator('.crumbs')).toContainText('项目概览')
    await button(page, '分享').click()
    await button(page, '分享当前界面').click()
    const dialog = page.getByRole('dialog', { name: '发送到会话' })
    await expect(dialog.locator('.chat-page-card')).toContainText('项目概览')
    await dialog.getByRole('button', { name: '陈良', exact: true }).click()
    await dialog.getByLabel('附言').fill('**请确认**')
    await dialog.getByRole('button', { name: '发送', exact: true }).click()
    await expect(dialog).toBeHidden()
    await phone.goto('/team#chat')
    await button(phone, '吴丽').tap()
    await expect(last(phone).locator('.thread-markdown strong')).toHaveText('请确认')
    await button(phone, 'Markdown 格式').tap()
    expect(await phone.locator('.thread-pane').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
    await button(phone, '打开界面：项目概览').last().tap()
    await expect(phone.getByRole('log', { name: '聊天记录' })).toHaveCount(0)
    await phone.goBack()
    await expect(button(phone, '打开界面：项目概览').last()).toBeVisible()
  } finally {
    await phone.close()
  }
})
