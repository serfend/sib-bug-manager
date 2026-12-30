import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test.beforeEach(async ({ page }) => {
  const updated = Date.now() - 60000
  const issue = {
    project: 1, owner: 1, reporter: 1, description: '', priority: 1, module: 0, version: 0,
    environment: 0, tags: [], followers: [], created: updated, history: [], updated, rev: 1,
  }
  const data: Workspace = {
    actor: 1, seen: { 1: updated },
    projects: [{ id: 1, name: '客户端' }],
    members: [{ id: 1, name: '吴丽', role: '项目管理员' }],
    issues: [
      { ...issue, id: 3, title: '订单搜索', state: 0 },
      { ...issue, id: 2, title: '订单筛选', state: 0 },
      { ...issue, id: 1, title: '历史记录', state: 2 },
    ],
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'motion', ...data } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    return route.abort()
  })
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText('缺陷管理')
})

test('mobile navigation traps focus, unwinds a nested menu and releases the page on resize', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const open = button(page, '展开导航')
  const close = button(page, '收起侧栏')
  await open.press('Enter')
  await expect(close).toBeFocused()
  await expect(page.locator('.stage')).toHaveJSProperty('inert', true)
  await page.keyboard.press('Shift+Tab')
  await expect(button(page, '账号菜单')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.popup')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button(page, '账号菜单')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await open.press('Enter')
  await page.setViewportSize({ width: 1120, height: 800 })
  await expect(page.locator('.stage')).toHaveJSProperty('inert', false)
  await button(page, '全局搜索').click()
  await expect(page.getByRole('combobox', { name: '全局搜索' })).toBeFocused()
})

test('view controls and keyboard board navigation preserve focus through review', async ({ page }) => {
  const search = page.getByRole('textbox', { name: '搜索缺陷' })
  await search.fill('订单')
  await button(page, '清空搜索').click()
  await expect(search).toBeFocused()
  await button(page, '列表').press('ArrowRight')
  await expect(button(page, '看板')).toBeFocused()
  await expect(button(page, '看板')).toHaveAttribute('aria-pressed', 'true')
  const cards = page.locator('.board button')
  await cards.first().press('ArrowRight')
  await expect(cards.last()).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(cards.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(cards.nth(1)).toBeFocused()
  await page.keyboard.press('Enter')
  await button(page, '上一条缺陷').click()
  await expect(page.locator('.to-right')).toHaveAttribute('data-step', '-1')
  await expect(page.locator('.drawer')).toHaveCSS('animation-name', 'none')
  await page.keyboard.press('Escape')
  await expect(cards.first()).toBeFocused()
})
