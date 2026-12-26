import { expect, test } from '@playwright/test'
import { api, createIssue, login } from './account'

test('bulk conflict clears selection but waits for sync before inviting a retry', async ({ page }) => {
  await login(page)
  const id = await createIssue(page, '批量同步甲')
  await createIssue(page, '批量同步乙')
  await page.goto('/')
  await page.getByLabel('搜索缺陷').fill('批量同步')
  const all = page.getByLabel('选择本页')
  const priorities = page.locator('tbody .col-priority')
  const batch = page.getByRole('button', { name: '批量修改优先级' })
  const toast = page.locator('.toast')
  async function update(priority: string) {
    await batch.click()
    const response = page.waitForResponse(
      (res) => res.url() === api + 'changes' && res.request().method() === 'POST',
    )
    await page.locator('.popup .menu-item').filter({ hasText: priority }).click()
    return response
  }

  await expect(priorities).toHaveText(['P2', 'P2'])
  await all.check()
  // Hold both the live feed's pull and the 409 refresh behind the same gate.
  const gate = Promise.withResolvers<void>()
  let syncing = false
  await page.route('**/team/api/sync?*', async (route) => {
    syncing = true
    await gate.promise
    await route.continue()
  })
  try {
    const other = await page.request.post(api + 'changes', {
      data: { project: 1, kind: 'edit', targets: [{ id, rev: 1 }], fields: { priority: 0 } },
    })
    expect(other.ok()).toBeTruthy()
    expect((await update('P1')).status()).toBe(409)
    const status = page.locator('.bulk[role=status]')
    await expect(status).toContainText('正在同步')
    await expect(status).not.toContainText('正在更新')
    await expect.poll(() => syncing).toBe(true)
    await expect(all).not.toBeChecked()
    await expect(all).toBeDisabled()
    await expect(page.locator('tbody input:checked')).toHaveCount(0)
    await expect(page.locator('tbody input:disabled')).toHaveCount(2)
    await expect(batch).toBeHidden()
    await expect(priorities).toHaveText(['P2', 'P2'])
    await expect(toast).toBeHidden()
  } finally {
    gate.resolve()
  }

  await expect(toast).toContainText('重新勾选')
  await expect(page.locator('.bulk')).toBeHidden()
  await expect(priorities).toHaveText(['P0', 'P2'])
  await expect(all).toBeEnabled()
  await all.check()
  const retry = await update('P0')
  expect(retry.ok()).toBeTruthy()
  expect(retry.request().postDataJSON().targets).toContainEqual({ id, rev: 2 })
  await expect(toast).toHaveText('已更新 1 条缺陷')
  await expect(priorities).toHaveText(['P0', 'P0'])
})
