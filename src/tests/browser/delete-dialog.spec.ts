import { expect, test, type Page } from '@playwright/test'
import { api, createIssue, login } from './account'

const item = '**/api/issues/*/attachments/*'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const deletion = (page: Page) => page.getByRole('dialog', { name: '删除附件' })

test.beforeEach(async ({ page }) => {
  await login(page)
  const id = await createIssue(page, '附件删除确认')
  for (const name of ['请求.log', '说明.txt']) {
    const response = await page.request.post(api + 'issues/' + id + '/attachments', {
      headers: { 'X-Sib-Filename': encodeURIComponent(name), 'Content-Type': 'application/octet-stream' },
      data: Buffer.from('test'),
    })
    expect(response.status()).toBe(201)
  }
  await page.goto('/#' + id)
  await expect(page.locator('.evidence-row')).toHaveCount(2)
})

test('Escape and backdrop dismiss only the idle attachment dialog', async ({ page }) => {
  const open = button(page, '删除 请求.log')
  for (const dismiss of [() => page.keyboard.press('Escape'), () => page.mouse.click(4, 4)]) {
    await open.click()
    await expect(deletion(page)).toBeVisible()
    await dismiss()
    await expect(deletion(page)).toBeHidden()
    await expect(open).toBeVisible()
  }
})

test('a slow delete blocks dismissal and duplicate requests, then allows an explicit retry', async ({ page }) => {
  const gate = Promise.withResolvers<void>()
  let requests = 0
  await page.route(item, async (route) => {
    if (route.request().method() !== 'DELETE' || ++requests > 1) return route.continue()
    await gate.promise
    return route.fulfill({ status: 503, json: { message: '服务暂不可用' } })
  })
  const dialog = deletion(page)
  await button(page, '删除 请求.log').click()
  try {
    await button(page, '确认删除').evaluate((el: HTMLButtonElement) => {
      el.click()
      el.click()
    })
    await expect.poll(() => requests).toBe(1)
    await expect(button(page, '删除中…')).toBeDisabled()
    await expect(button(page, '取消')).toBeDisabled()
    // Exercise the cancel handler even when the browser supports closedby="none".
    const allowed = await dialog.evaluate((el) => el.dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(allowed).toBe(false)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.mouse.click(4, 4)
    await expect(dialog).toHaveJSProperty('open', true)
    expect(requests).toBe(1)
  } finally {
    gate.resolve()
  }
  await expect(dialog.getByRole('alert')).toContainText('删除失败：服务暂不可用')
  await expect(dialog).toContainText('请求.log')
  await expect(button(page, '取消')).toBeEnabled()
  await button(page, '重试删除').click()
  await expect(dialog).toBeHidden()
  await expect(button(page, '删除 请求.log')).toHaveCount(0)
  await expect(button(page, '删除 说明.txt')).toBeVisible()
  expect(requests).toBe(2)
})

test('SSE can remove a pending target without locking or dismissing the next delete', async ({ page }) => {
  const gate = Promise.withResolvers<void>()
  await page.route(item, async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue()
    // Allow the server to broadcast the deletion before the browser receives the response.
    const response = await route.fetch()
    await gate.promise
    return route.fulfill({ response })
  })
  const dialog = deletion(page)
  try {
    await button(page, '删除 请求.log').click()
    await button(page, '确认删除').click()
    await expect(page.locator('.evidence-row')).toHaveCount(1)
    await expect(dialog).toBeHidden()
    await button(page, '删除 说明.txt').click()
    await expect(button(page, '确认删除')).toBeEnabled()
  } finally {
    gate.resolve()
  }
  await expect(page.locator('.toast')).toHaveText('已删除附件')
  await expect(dialog).toContainText('说明.txt')
  await button(page, '取消').click()
  await expect(dialog).toBeHidden()
  await expect(button(page, '删除 说明.txt')).toBeVisible()
})
