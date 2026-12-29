import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { api, createIssue, login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const preview = (page: Page) => page.getByRole('dialog', { name: '文本预览' })

async function upload(page: Page, name: string, data: Buffer) {
  const actor = await login(page)
  const issue = await createIssue(page, '文本预览：' + name)
  const list = api + 'issues/' + issue + '/attachments'
  const response = await page.request.post(list, {
    headers: { 'X-Sib-Filename': encodeURIComponent(name), 'Content-Type': 'application/octet-stream' },
    data,
  })
  expect(response.status()).toBe(201)
  return { actor, issue, list, url: list + '/' + (await response.json()).id }
}

async function checkDownload(page: Page, action: string, name: string, data: Buffer) {
  const ready = page.waitForEvent('download')
  await button(page, action).click()
  const file = await ready
  expect(file.suggestedFilename()).toBe(name)
  expect(await readFile(await file.path())).toEqual(data)
}

test('long LOG previews plain UTF-8 on demand and downloads all bytes on mobile', async ({ page }) => {
  const name = '设备启动诊断'.repeat(8) + '.log'
  const header = '连接超时\r\n\tat <anonymous> &lt;日志&gt;\r\n'
  // Only the first byte of the next Chinese character fits in the preview.
  const prefix = header + 'x'.repeat(64 * 1024 - Buffer.byteLength(header) - 1)
  const data = Buffer.from(prefix + '结束\r\n'.repeat(2000))
  const { actor, issue, url } = await upload(page, name, data)
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'GET' && request.url().startsWith(url)) requests.push(request.url())
  })
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/#' + issue)
  await expect(button(page, '下载 ' + name)).toBeVisible()
  expect(requests).toEqual([])
  const response = page.waitForResponse(url)
  await button(page, '预览 ' + name).click()
  const result = await response
  expect(result.request().headers()['x-sib-actor']).toBe(String(actor))
  expect(result.headers()['content-disposition']).toMatch(/^attachment;/)
  const dialog = preview(page)
  const text = dialog.locator('pre')
  await expect(text).toHaveJSProperty('textContent', prefix)
  await expect(text.locator('*')).toHaveCount(0)
  await expect(dialog).toContainText('预览已截断，仅显示前 64 KB')
  expect(requests).toEqual([url])
  for (const target of [page.locator('.drawer .dialog-body'), dialog, text]) {
    expect(await target.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }
  expect(await text.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await expect(button(page, '关闭预览')).toBeInViewport()
  await checkDownload(page, '下载完整文件', name, data)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(button(page, '下载 ' + name)).toBeVisible()
})

test('TXT retries in place and closes when the attachment is removed', async ({ page }) => {
  const name = '排查记录.txt'
  const data = Buffer.from('正常启动\r\n\t设备 <init> 完成\r\n')
  const { issue, url } = await upload(page, name, data)
  await page.goto('/#' + issue)
  await checkDownload(page, '下载 ' + name, name, data)
  await page.route(url, (route) => route.fulfill({ status: 503, json: { message: '暂时离线' } }), { times: 1 })
  await button(page, name).click()
  const dialog = preview(page)
  await expect(dialog.getByRole('alert')).toContainText('暂时离线')
  await button(page, '重试').click()
  await expect(dialog.locator('pre')).toHaveJSProperty('textContent', data.toString())
  await expect(dialog).not.toContainText('已截断')
  expect((await page.request.delete(url)).status()).toBe(204)
  await expect(dialog).toBeHidden()
  await expect(button(page, '预览 ' + name)).toHaveCount(0)
  await expect(page.locator('.issue-title')).toBeVisible()
})

test('closing a pending preview aborts the request and allows reopening', async ({ page }) => {
  const name = '连接.txt'
  const { issue, url } = await upload(page, name, Buffer.from('已连接'))
  const gate = Promise.withResolvers<void>()
  await page.goto('/#' + issue)
  await page.route(url, async (route) => {
    await gate.promise
    await route.continue()
  }, { times: 1 })
  const started = page.waitForRequest(url)
  const failed = page.waitForEvent('requestfailed', (request) => request.url() === url)
  try {
    await button(page, name).click()
    await started
    await expect(preview(page).getByRole('status')).toContainText('正在加载')
    await button(page, '关闭预览').click()
    await expect(preview(page)).toBeHidden()
  } finally {
    gate.resolve()
  }
  await failed
  await button(page, name).click()
  await expect(preview(page).locator('pre')).toHaveText('已连接')
})

test('denied list refresh clears the preview even after access returns', async ({ page }) => {
  const name = '访问记录.log'
  const { issue, list } = await upload(page, name, Buffer.from('仅限项目成员'))
  await page.goto('/#' + issue)
  await button(page, name).click()
  await expect(preview(page).locator('pre')).toHaveText('仅限项目成员')
  await page.route(list, (route) => route.fulfill({ status: 403, json: { message: '无权访问' } }), { times: 1 })
  const change = await page.request.post(api + 'changes', {
    data: { kind: 'comment', project: 1, targets: [{ id: issue }], text: '更新排查进度' },
  })
  expect(change.ok()).toBeTruthy()
  await expect(preview(page)).toBeHidden()
  await expect(page.getByRole('alert')).toContainText('无权访问')
  await expect(button(page, name)).toHaveCount(0)
  await button(page, '重新加载').click()
  await expect(button(page, name)).toBeVisible()
  await expect(preview(page)).toHaveCount(0)
})
