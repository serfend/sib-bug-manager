import { expect, test, type Page } from '@playwright/test'
import { createIssue, login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function holdChunk(page: Page, chunk: string) {
  const gate = Promise.withResolvers<void>()
  await page.route('**/assets/' + chunk + '-*.js', async route => {
    await gate.promise
    await route.continue()
  })
  return gate.resolve
}

test('a delayed department chunk shows a responsive skeleton until the page is ready', async ({ page }, info) => {
  await login(page)
  const release = await holdChunk(page, 'department-management')
  try {
    await page.goto('/team#departments')
    const status = page.getByRole('status', { name: '正在加载部门管理…' })
    await expect(status).toHaveAttribute('aria-busy', 'true')
    await expect(status.locator('.sk-table')).toBeVisible()
    await page.screenshot({ path: info.outputPath('directory.png'), animations: 'disabled' })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 360, height: 800 })
    await expect(status.locator('[aria-hidden]')).toHaveCSS('animation-name', 'none')
    await expect.poll(() => page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await page.screenshot({ path: info.outputPath('directory-mobile.png'), animations: 'disabled' })
  } finally {
    release()
  }
  await expect(page.getByRole('heading', { name: '部门管理' })).toBeVisible()
  await expect(page.locator('.chunk-skeleton')).toHaveCount(0)
})

test('report and chat chunks keep the surrounding navigation available', async ({ page }, info) => {
  await login(page)
  const report = await holdChunk(page, 'reports')
  const chat = await holdChunk(page, 'chat')
  try {
    await page.goto('/')
    await button(page, '质量分析').click()
    await button(page, '统计分析').click()
    await expect(page.locator('main h1')).toHaveText('统计分析')
    await expect(page.locator('.chunk-skeleton .sk-chart')).toBeVisible()
    await page.screenshot({ path: info.outputPath('report.png'), animations: 'disabled' })
    await button(page, '即时沟通').click()
    await expect(page.locator('.chunk-skeleton .sk-thread')).toBeVisible()
    await page.screenshot({ path: info.outputPath('chat.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.sk-thread')).toBeHidden()
    await expect(page.locator('.sk-people').first()).toBeVisible()
    await page.screenshot({ path: info.outputPath('chat-mobile.png'), animations: 'disabled' })
  } finally {
    report()
    chat()
  }
  await expect(page.locator('.chat-index')).toBeVisible()
  await expect(page.locator('.chunk-skeleton')).toHaveCount(0)
})

test('forwarding can be dismissed before its chunk arrives without closing the issue', async ({ page }, info) => {
  await login(page)
  const title = '转发加载时保留详情'
  const id = await createIssue(page, title)
  await page.goto('/#' + id)
  const release = await holdChunk(page, 'forward-issue')
  const dialog = page.getByRole('dialog', { name: '发送到会话', exact: true })
  try {
    await button(page, '发送到会话').click()
    await expect(dialog.getByRole('status', { name: '正在加载会话列表…' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('forward.png'), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.issue-title')).toHaveText(title)
  } finally {
    release()
  }
  await button(page, '发送到会话').click()
  await expect(dialog.getByLabel('附言')).toBeVisible()
  await expect(dialog.locator('.chunk-skeleton')).toHaveCount(0)
})

test('mail and editor tool skeletons stay inside the requested surface', async ({ page }, info) => {
  await login(page)
  await page.goto('/')
  const mail = await holdChunk(page, 'mail-settings')
  const tool = await holdChunk(page, 'data-tools')
  try {
    await button(page, '系统管理').click()
    await button(page, '系统邮箱').click()
    const dialog = page.getByRole('dialog', { name: '系统邮箱' })
    await expect(dialog.locator('.sk-form-nav')).toBeVisible()
    await page.screenshot({ path: info.outputPath('mail.png'), animations: 'disabled' })
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await button(page, '新建缺陷').click()
    await button(page, '数据工具').click()
    await expect(page.locator('.measurement-panel .sk-tool')).toBeVisible()
    await expect(page.getByLabel('缺陷标题', { exact: true })).toBeEditable()
  } finally {
    mail()
    tool()
  }
  await expect(button(page, '关闭数据工具')).toBeVisible()
  await expect(page.locator('.chunk-skeleton')).toHaveCount(0)
})
