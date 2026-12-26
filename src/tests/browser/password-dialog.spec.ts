import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const endpoint = '**/team/api/auth/password'
const newPassword = 'mock-new-password'
const fields = [
  ['当前密码', 'mock-current-password'],
  ['新密码', newPassword],
  ['确认新密码', newPassword],
]
const success = '密码已更新，其他设备已退出登录'

test.beforeEach(async ({ page }) => {
  const data: Workspace = {
    actor: 1,
    projects: [{ id: 1, name: '客户端' }],
    members: [{ id: 1, name: '吴丽', role: '项目管理员' }],
    issues: [],
    seen: {},
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'password', ...data } })
    return route.abort()
  })
  await page.goto('/')
})

async function openPassword(page: Page) {
  await page.getByRole('button', { name: '账号菜单' }).click()
  await page.getByRole('button', { name: '修改密码' }).click()
  return page.getByRole('dialog', { name: '修改密码' })
}

async function prepare(page: Page, firstError?: string) {
  const gate = Promise.withResolvers<void>()
  let requests = 0
  await page.route(endpoint, async (route) => {
    if (route.request().method() !== 'POST') return route.abort()
    if (++requests === 1 && firstError)
      return route.fulfill({ status: 400, json: { message: firstError } })
    await gate.promise
    return route.fulfill({ json: { ok: true } })
  })
  const dialog = await openPassword(page)
  for (const [name, value] of fields) await dialog.getByLabel(name, { exact: true }).fill(value)
  return { dialog, requests: () => requests, release: gate.resolve }
}

test('a pending password change locks the form and blocks all dismissal paths', async ({ page }) => {
  const { dialog, requests, release } = await prepare(page)
  try {
    await dialog.locator('form').evaluate((form: HTMLFormElement) => {
      form.requestSubmit()
      form.requestSubmit()
    })
    await expect.poll(requests).toBe(1)
    const saving = dialog.getByRole('button', { name: '保存中…' })
    await expect(saving).toBeDisabled()
    await expect(saving).toHaveAttribute('aria-busy', 'true')
    for (const [name] of fields) await expect(dialog.getByLabel(name, { exact: true })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: '取消' })).toBeDisabled()
    await dialog.getByRole('button', { name: '关闭' }).click()
    await page.keyboard.press('Escape')
    await page.locator('.backdrop').click({ position: { x: 4, y: 4 } })
    await page.evaluate(() => (location.hash = '42'))
    await expect(page).toHaveURL('/')
    await expect(saving).toBeVisible()
  } finally {
    release()
  }
  await expect(page.getByText(success)).toBeVisible()
  await expect(dialog).toBeHidden()
  expect(requests()).toBe(1)
})

test('password validation and a failed request preserve inputs for a clean retry', async ({ page }) => {
  const { dialog, requests, release } = await prepare(page, '当前密码不正确')
  const save = dialog.getByRole('button', { name: '保存修改' })
  const error = dialog.getByRole('alert')
  try {
    const confirm = dialog.getByLabel('确认新密码')
    await confirm.fill('different')
    await save.click()
    await expect(error).toHaveText('两次输入的密码不一致')
    expect(requests()).toBe(0)
    await confirm.fill(newPassword)
    await save.click()
    await expect(error).toHaveText('当前密码不正确')
    await expect(dialog.getByRole('button', { name: '取消' })).toBeEnabled()
    for (const [name, value] of fields) {
      const input = dialog.getByLabel(name, { exact: true })
      await expect(input).toBeEditable()
      await expect(input).toHaveAttribute('type', 'password')
      await expect(input).toHaveValue(value)
    }
    await dialog.getByLabel('当前密码').fill('mock-corrected-password')
    await save.click()
    await expect.poll(requests).toBe(2)
    await expect(error).toBeHidden()
  } finally {
    release()
  }
  await expect(page.getByText(success)).toBeVisible()
  await expect(dialog).toBeHidden()
  expect(requests()).toBe(2)
})

test('password errors never echo a submitted password', async ({ page }) => {
  const { dialog } = await prepare(page, '无法保存：' + newPassword)
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog.getByRole('alert')).toContainText('暂时无法确认密码是否已更新')
  await expect(dialog).not.toContainText(newPassword)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('a late password response cannot dismiss a replacement dialog', async ({ page }) => {
  const { dialog, requests, release } = await prepare(page)
  const response = page.waitForResponse(endpoint)
  try {
    await dialog.getByRole('button', { name: '保存修改' }).click()
    await expect.poll(requests).toBe(1)
    // Simulate a workspace-level replacement that bypasses the modal's close handler.
    await page.getByRole('button', { name: '帮助中心' }).dispatchEvent('click')
    await page.getByRole('dialog', { name: '帮助中心' }).getByRole('button', { name: '关闭' }).click()
    await openPassword(page)
    for (const [name] of fields) await expect(dialog.getByLabel(name, { exact: true })).toHaveValue('')
  } finally {
    release()
  }
  await (await response).finished()
  await dialog.getByLabel('当前密码').fill('mock-second-attempt')
  await expect(page.getByText(success)).toBeHidden()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toBeHidden()
})
