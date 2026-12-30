import { expect, test } from '@playwright/test'
import { archiveInput } from '../fixtures/verification-plan.mjs'
import { api, createIssue, login } from './account'

test('list, board and mixed selection require a submitted plan for each new acceptance', async ({ page }) => {
  await login(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const change = async (data: object) => {
    const response = await page.request.post(api + 'changes', { data })
    expect(response.ok()).toBeTruthy()
  }
  const missing = await createIssue(page, '验收门槛：缺方案')
  const ready = await createIssue(page, '验收门槛：已归档')
  const ids = [missing, ready]
  for (const state of [1, 2]) {
    await change({ kind: 'edit', targets: ids.map((id) => ({ id, rev: state })), fields: { state } })
  }
  await change(archiveInput(ready, 3))
  await page.goto('/#project=1')
  await page.getByPlaceholder('搜索缺陷标题或编号').fill('验收门槛：')
  await button('看板').click()
  const lanes = page.locator('.board section')
  const card = lanes.nth(2).locator('[data-review-id="' + missing + '"]')
  await card.dragTo(lanes.nth(3))
  await expect(page.locator('.toast')).toContainText('请先提交验证方案')
  await expect(card).toBeVisible()

  await button('列表').click()
  const closed = page.locator('.popup').getByRole('button', { name: '已关闭' })
  await button('SIB-' + missing + ' 状态').click()
  await expect(closed).toHaveCount(0)
  await button('验收前先提交方案').click()
  await expect(button('确认验收')).toBeDisabled()
  await button('关闭').click()

  for (const id of ids) await page.getByRole('checkbox', { name: '选择 SIB-' + id, exact: true }).check()
  await button('批量修改状态').click()
  await expect(closed).toHaveCount(0)
  await page.keyboard.press('Escape')
  await button('1 条待提交方案').click()
  await expect(page.locator('.issue-title')).toHaveText('验收门槛：缺方案')
  await button('提交方案').click()
  await page.getByLabel('方案名称').fill('重新验证')
  await expect(button('提交并归档')).toBeDisabled()
  await page.getByLabel('验证步骤').fill('复测问题并记录实际结果')
  await page.route('**/api/changes', (route) =>
    route.fulfill({ status: 503, json: { message: '方案提交失败' } }), { times: 1 })
  await button('提交并归档').click()
  await expect(page.locator('.toast')).toHaveText('方案提交失败')
  await expect(page.getByLabel('验证步骤')).toHaveValue('复测问题并记录实际结果')
  await expect(page.locator('.plan-heading')).toContainText('提交方案后才可确认验收')
  await button('提交并归档').click()
  await expect(button('确认验收')).toBeEnabled()
  await expect(page.locator('.flow .status')).toHaveText('待验证')
  await button('关闭').click()
  await expect(button('1 条待提交方案')).toHaveCount(0)
  await button('批量修改状态').click()
  await closed.click()
  for (const id of ids) await expect(button('SIB-' + id + ' 状态')).toHaveText('已关闭')
})
