import { expect, test, type Page } from '@playwright/test'
import { moveMessages } from '../../shared/workspace.mjs'
import { api, createIssue, login, password } from './account'

const action = (page: Page, name: string) =>
  page.locator('.flow').getByRole('button', { name, exact: true })

test('return to pending fits 320px, locks both actions and preserves drafts through a retry', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await login(page)
  const id = await createIssue(page, '退回待处理后保留草稿')
  await page.goto('/#' + id)
  await action(page, '开始处理').click()
  const flow = page.locator('.flow')
  const back = action(page, '退回待处理')
  const submit = action(page, '提交验证')
  await expect(flow.locator('.status')).toHaveText('处理中')
  await expect(flow.locator('.btn.primary')).toHaveText('提交验证')
  await expect(back).toBeEnabled()
  await page.evaluate(() => document.fonts.ready)
  await expect(back).toBeInViewport({ ratio: 1 })
  await expect(submit).toBeInViewport({ ratio: 1 })
  expect(await flow.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)

  const comment = page.getByPlaceholder('添加评论…')
  await comment.fill('留待补充的评论')
  await page.route('**/api/issues/*/attachments', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { message: '附件暂不可用' } })
      : route.continue(),
  )
  const attachment = page.getByLabel('选择附件')
  await expect(attachment).toBeEnabled()
  await attachment.setInputFiles({
    name: '草稿.log', mimeType: 'text/plain', buffer: Buffer.from('draft'),
  })
  const draft = page.getByRole('button', { name: '移除 草稿.log' })
  await expect(draft).toBeVisible()

  const gate = Promise.withResolvers<void>()
  const edits: object[] = []
  await page.route('**/api/changes', async (route) => {
    const input = route.request().postDataJSON()
    if (input.kind !== 'edit') return route.continue()
    edits.push(input)
    if (edits.length > 1) return route.continue()
    await gate.promise
    return route.fulfill({ status: 503, json: { message: '状态更新失败' } })
  })
  try {
    await back.dblclick()
    await expect.poll(() => edits.length).toBe(1)
    await expect(back).toBeDisabled()
    await expect(submit).toBeDisabled()
  } finally {
    gate.resolve()
  }
  await expect(page.locator('.toast')).toHaveText('状态更新失败')
  await expect(back).toBeEnabled()
  await expect(submit).toBeEnabled()
  await expect(comment).toHaveValue('留待补充的评论')
  await expect(draft).toBeVisible()
  await back.click()
  await expect(flow.locator('.status')).toHaveText('待处理')
  await expect(flow.getByRole('button')).toHaveText(['转为挂起', '开始处理'])
  const latest = page.locator('.activity').first()
  await expect(latest).toContainText('将状态修改为 待处理')
  await expect(latest).not.toContainText('验证未通过')
  await expect(comment).toHaveValue('留待补充的评论')
  await expect(draft).toBeVisible()
  const edit = expect.objectContaining({ targets: [{ id, rev: 2 }], fields: { state: 0 } })
  expect(edits).toEqual([edit, edit])
})

test('verification return stays distinct, with acceptance restricted and observers read-only', async ({ page, browser }) => {
  await login(page)
  const id = await createIssue(page, '验证退回与验收权限')
  await page.goto('/#' + id)
  await action(page, '开始处理').click()
  await expect(action(page, '退回待处理')).toBeEnabled()

  const dev = await browser.newPage()
  const viewer = await browser.newPage()
  try {
    const invite = await page.request.post(api + 'admin/invites', { data: { project: 1, role: '观察员' } })
    expect(invite.ok()).toBeTruthy()
    const { code } = await invite.json()
    const account = await viewer.request.post(api + 'auth/register', {
      data: { name: '流转观察员', login: 'flow-viewer', password, code },
    })
    expect(account.ok()).toBeTruthy()
    await viewer.goto(page.url())
    await expect(viewer.locator('.flow .status')).toHaveText('处理中')
    await expect(viewer.locator('.flow')).toContainText('只读')
    await expect(viewer.locator('.flow button')).toHaveCount(0)

    await login(dev, 'chen')
    await dev.goto(page.url())
    await expect(action(dev, '退回待处理')).toBeEnabled()
    await action(dev, '提交验证').click()
    await expect(dev.locator('.flow .status')).toHaveText('待验证')
    await expect(action(dev, '退回待处理')).toHaveCount(0)
    await expect(action(dev, '确认验收')).toHaveAttribute('title', moveMessages.permission)
    await expect(action(dev, '确认验收')).toBeDisabled()
    await expect(action(page, '确认验收')).toHaveAttribute('title', /提交验证方案/)
    await expect(action(page, '确认验收')).toBeDisabled()
    await expect(viewer.locator('.flow .status')).toHaveText('待验证')
    await expect(viewer.locator('.flow button')).toHaveCount(0)
    await action(dev, '退回').click()
    await expect(dev.locator('.flow .status')).toHaveText('处理中')
    await expect(dev.locator('.activity').first()).toContainText('将状态修改为 处理中（验证未通过）')
  } finally {
    await dev.close()
    await viewer.close()
  }
})
