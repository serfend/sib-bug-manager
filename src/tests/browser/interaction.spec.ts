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
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 客户端')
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

test('chart emphasis can be pinned, cleared and reset across modes without changing readings', async ({ page }) => {
  await button(page, '质量分析').click()
  await button(page, '统计分析').click()
  const created = button(page, '突出显示新增')
  await created.click()
  await expect(created).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.sa-plot [data-highlight=false]')).toHaveCount(3)
  const slider = page.getByRole('slider', { name: '趋势日期' })
  await slider.press('End')
  await expect(slider).toHaveAttribute('aria-valuetext', /新增 3，关闭 0，重开 0，验证退回 0/)
  await slider.press('Escape')
  await expect(created).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.sa-tip')).toBeHidden()
  await created.click()
  await button(page, '每日流转').press('ArrowRight')
  await expect(button(page, '日末存量')).toBeFocused()
  await expect(page.locator('.sa-legend [aria-pressed=true]')).toHaveCount(0)
})

test('reduced motion also covers selection markers, tooltips, charts and floating layers', async ({ page }) => {
  const control = button(page, '列表')
  const marker = () => control.evaluate((el) => getComputedStyle(el, '::before').animationName)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await button(page, '账号菜单').click()
  await button(page, '跟随系统').click()
  await page.keyboard.press('Escape')
  await expect.poll(marker).toBe('marker-in')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(marker).toBe('none')
  await expect(page.locator('.sib-spark').first()).toHaveCSS('animation-name', 'none')
  await button(page, '帮助中心').hover()
  await expect(page.getByRole('tooltip')).toBeInViewport({ ratio: 1 })
  await button(page, '新建缺陷').click()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.getByRole('dialog', { name: '新建缺陷' }).getByRole('button', { name: '优先级' }).click()
  await expect(page.locator('.popup')).toBeVisible()
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(button(page, '新建缺陷')).toBeFocused()
})

test('motion defaults to on and remembers explicit choices even when the system reduces motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const menu = page.getByRole('dialog', { name: '账号菜单' })
  const mode = (name: string) => menu.getByRole('button', { name, exact: true })
  await button(page, '账号菜单').click()
  await expect(mode('开启')).toHaveAttribute('aria-pressed', 'true')
  await expect(menu).toContainText('已开启')
  await mode('跟随系统').click()
  await page.reload()
  await button(page, '账号菜单').click()
  await expect(mode('跟随系统')).toHaveAttribute('aria-pressed', 'true')
  await expect(menu).toContainText('已关闭')
  await expect(menu).toHaveCSS('animation-name', 'none')
  await mode('开启').click()
  await expect(menu).toContainText('已开启')
  await expect(menu).toHaveCSS('animation-name', 'menu-open')
  await page.reload()
  await expect(page.locator('main')).toHaveCSS('animation-name', 'page-in')
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)

  // Observe actual playback, not just a declaration on an already mounted element.
  const played = page.evaluate(() => new Promise<void>((resolve) => {
    document.addEventListener('animationstart', (event) => {
      if (event.animationName === 'drawer-open') resolve()
    })
  }))
  await button(page, '消息中心').click()
  await played
  await page.keyboard.press('Escape')
  await button(page, '账号菜单').click()
  await expect(mode('开启')).toHaveAttribute('aria-pressed', 'true')
  await mode('跟随系统').click()
  await expect(menu).toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(menu).toContainText('已开启')
  await mode('关闭').click()
  await expect(menu).toHaveCSS('animation-name', 'none')
  await page.reload()
  await expect(page.locator('main')).toHaveCSS('animation-name', 'none')
})
