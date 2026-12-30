import { expect, test, type Page } from '@playwright/test'
import { png } from '../fixtures/attachment-png.mjs'
import { login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const editor = (page: Page) => page.getByRole('textbox', { name: '输入消息' })

test('chat: preserve inline selection, adjacent images and whitespace through retry and reload', async ({ page }) => {
  await login(page)
  await page.goto('/team#chat')
  await button(page, '项目群').click()
  const input = editor(page)
  const images = input.locator('.thread-draft-image img')
  await input.fill('  甲乙  ')
  for (let i = 0; i < 3; i++) await input.press('ArrowLeft')
  expect(await input.evaluate(() => window.getSelection()?.anchorOffset)).toBe(3)
  const choose = page.waitForEvent('filechooser')
  await button(page, '添加图片').click()
  await (await choose).setFiles(['甲.png', '乙.png'].map((name) => ({ name, mimeType: 'image/png', buffer: png })))
  await expect(images).toHaveCount(2)
  await input.press('Backspace')
  await expect(images).toHaveCount(1)
  await input.press('Control+z')
  await expect(images).toHaveCount(2)
  await input.press('Shift+Enter')
  await input.press('Shift+Enter')
  await input.evaluate((el, data) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([new Uint8Array(data)], '粘贴.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, Array.from(png))
  await expect(images).toHaveCount(3)
  await page.keyboard.insertText('末')
  await page.route('**/project/messages', (route) => route.abort(), { times: 1 })
  await input.press('Enter')
  await expect(button(page, '重试发送')).toBeEnabled()
  await expect(images).toHaveCount(3)
  await button(page, '重试发送').click()
  await expect(images).toHaveCount(0)
  await expect(input).toBeFocused()
  const body = page.getByRole('log').locator('.thread-bubble p').last()
  async function verify() {
    await expect(body.locator('img')).toHaveCount(3)
    expect(await body.evaluate((el) => Array.from(el.childNodes, (node) =>
      node instanceof HTMLElement ? node.querySelector('img')?.alt : node.textContent
    ))).toEqual(['  甲', '甲.png', '乙.png', '\n\n', '粘贴.png', '末乙  '])
  }
  await verify()
  await page.reload()
  await button(page, '项目群').click()
  await verify()
  await body.getByAltText('粘贴.png').click()
  await expect(page.getByRole('dialog', { name: '粘贴.png' })).toBeVisible()
  await button(page, '关闭预览').click()
  await page.setViewportSize({ width: 360, height: 740 })
  await expect(body).toBeVisible()
  expect(await page.getByRole('log').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
})

test('chat: drop into text, restore draft, preview, remove and send a standalone image', async ({ page }) => {
  await login(page)
  await page.goto('/team#chat')
  await button(page, '项目群').click()
  const input = editor(page)
  const image = input.getByAltText('项目群.png')
  const screenshot = await page.locator('.chat-heading').screenshot()
  await input.fill('甲乙')
  await input.evaluate((el, data) => {
    const range = document.createRange()
    range.setStart(el.querySelector('p')!.firstChild!, 1)
    range.collapse(true)
    const { left, top, height } = range.getBoundingClientRect()
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([new Uint8Array(data)], '项目群.png', { type: 'image/png' }))
    el.dispatchEvent(new DragEvent('drop', {
      clientX: left, clientY: top + height / 2, dataTransfer, bubbles: true, cancelable: true,
    }))
  }, Array.from(screenshot))
  await expect(image).toBeVisible()
  await button(page, '发起会话').click()
  await page.getByRole('dialog').getByRole('button', { name: '与陈良私聊' }).click()
  await expect(page.locator('.chat-heading h2')).toHaveText('陈良')
  await expect(image).toHaveCount(0)
  await button(page, '项目群').click()
  await expect(image).toBeVisible()
  expect(await image.evaluate((el) => {
    const node = el.closest('.thread-draft-image')!
    return [node.previousSibling?.textContent, node.nextSibling?.textContent]
  })).toEqual(['甲', '乙'])
  await image.click()
  await expect(page.getByRole('dialog', { name: '项目群.png' })).toBeVisible()
  await button(page, '关闭预览').click()
  await image.hover()
  await button(page, '移除图片').click()
  await expect(input).toHaveText('甲乙')
  await expect(image).toHaveCount(0)
  await input.press('Control+a')
  await page.locator('.thread-editor input[type=file]').setInputFiles({
    name: '项目群.png', mimeType: 'image/png', buffer: screenshot,
  })
  await expect(input).toHaveText('')
  await input.press('Enter')
  await expect(page.getByRole('log').locator('.thread-bubble').last().getByAltText('项目群.png')).toBeVisible()
  await expect(input).toBeFocused()
  await input.press('Control+z')
  await expect(image).toHaveCount(0)
})
