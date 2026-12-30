import { expect, test } from '@playwright/test'
import { api, login, password } from './account'
import { png } from '../fixtures/attachment-png.mjs'

test('an observer can review the complete record but cannot append evidence or a plan', async ({ page, browser }) => {
  await login(page)
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('新建缺陷').click()
  await page.getByPlaceholder('简要描述遇到的问题').fill('归档记录复核')
  await button('型号管理').click()
  await button('新增型号').click()
  await page.getByLabel('型号名称').fill('ST-04')
  await button('新增并选用').click()
  await expect(button('选择已有产品型号')).toHaveText('ST-04')
  await page.getByLabel('样品是否变更').selectOption('true')
  await page.getByLabel('变更内容').fill('调整面板编号')
  await page.getByLabel('验证类型').selectOption('both')
  await page.getByLabel('选择电流输出图').setInputFiles({ name: '输出.png', mimeType: 'image/png', buffer: png })
  await button('创建缺陷').click()
  await button('提交方案').click()
  await page.getByLabel('方案名称').fill('编号复核')
  const steps = page.getByLabel('验证步骤')
  await steps.fill('对照归档记录')
  // The plan and the underlying issue both accept screenshots, but the catalog must not.
  await button('产品型号管理').click()
  const pasted = await page.getByLabel('搜索产品型号').evaluate((node) => {
    const data = new DataTransfer()
    data.items.add(new File(['unrelated'], 'other.png', { type: 'image/png' }))
    return node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  expect(pasted).toBe(true)
  await button('返回方案').click()
  await expect(steps).toHaveValue('对照归档记录')
  await expect(page.getByRole('button', { name: '预览待上传图片 other.png' })).toHaveCount(0)
  await button('提交并归档').click()
  await expect(page.locator('.plan-content')).toContainText('对照归档记录')
  await button('另存为新版').click()
  await expect(steps).toHaveValue('对照归档记录')
  await steps.fill('复核更新后的面板编号')
  await button('提交并归档新版').click()
  await expect(page.locator('.plan-content')).toContainText('基于 V1')

  const invite = await page.request.post(api + 'admin/invites', { data: { project: 1, role: '观察员' } })
  expect(invite.ok()).toBeTruthy()
  const viewer = await browser.newPage({ viewport: { width: 360, height: 780 } })
  try {
    const { code } = await invite.json()
    const account = await viewer.request.post(api + 'auth/register', {
      data: { name: '记录复核员', login: 'record-reviewer', password, code },
    })
    expect(account.ok()).toBeTruthy()
    await viewer.goto(page.url())
    await expect(viewer.locator('.model-property')).toContainText('ST-04')
    await expect(viewer.locator('.sample-details')).toContainText('调整面板编号')
    await expect(viewer.locator('.sample-details')).toContainText('体内和体外')
    await viewer.getByRole('button', { name: /编号复核/ }).click()
    await expect(viewer.locator('.plan-content')).toContainText('复核更新后的面板编号')
    await viewer.getByLabel('历史版本').selectOption('1')
    await expect(viewer.locator('.plan-content')).toContainText('对照归档记录')
    await expect(viewer.getByRole('button', { name: '预览 输出.png' })).toBeVisible()
    await expect(viewer.getByRole('button', { name: /提交方案|新建方案|另存为新版|添加电流输出图|编辑缺陷/ })).toHaveCount(0)
    expect(await viewer.locator('.drawer .dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  } finally {
    await viewer.close()
  }
})
