import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const release = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const ids = (version: Locator) => version.locator('.flat-row .dim')
const refresh = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const longTitle = '离线恢复后同步队列重复提交超长批次编号' + 'AB12345678'.repeat(5)

async function start(page: Page) {
  const updated = Date.now() - 60_000
  const issue = {
    project: 1, version: 0, owner: 0, reporter: 1, state: 0, priority: 1, module: 0, environment: 0,
    description: '', tags: [], followers: [], created: updated - 86400000, updated, history: [], rev: 1,
  }
  const data: Workspace = {
    actor: 1,
    seen: { 1: updated },
    projects: [{ id: 1, name: '客户端' }, { id: 2, name: '服务端' }],
    members: [{ id: 1, name: '林航', role: '项目管理员' }],
    issues: [
      { ...issue, id: 18, project: 2, title: '接口超时' },
      { ...issue, id: 17, version: 2, title: '旧版已修复', state: 3 },
      { ...issue, id: 16, version: 1, title: '旧版提示', priority: 3 },
      { ...issue, id: 15, title: '已修复未指派', state: 3, priority: 0 },
      { ...issue, id: 14, title: '编辑冲突', state: 1, owner: 99, updated: updated - 1000 },
      { ...issue, id: 13, title: longTitle, priority: 2 },
      { ...issue, id: 12, title: '上传重试', state: 2 },
      { ...issue, id: 11, title: '登录异常', state: 1, priority: 0, owner: 1, updated: updated - 2000 },
    ],
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'releases', ...data } })
    return route.abort()
  })
  await page.goto('/')
  await button(page, '质量分析').click()
  await button(page, '版本风险').click()
  return data
}

test('each version switches one list between blockers, open and unassigned issues by keyboard', async ({ page }) => {
  await start(page)
  const latest = release(page, 'v2.5.0')
  const previous = release(page, 'v2.4.1')
  const open = button(latest, '未关闭 4 条')
  const unassigned = button(latest, '未分配 2 条')
  const blockers = ['SIB-11', 'SIB-12', 'SIB-14']
  await expect(latest.locator('summary')).toContainText('阻塞缺陷 3 条')
  await expect(ids(latest)).toHaveText(blockers)
  await expect(previous).toContainText('仅余 P2 / P3 缺陷')
  await expect(release(page, 'v2.4.0')).toContainText('所有缺陷均已关闭')

  await open.press('Enter')
  await expect(open).toHaveAttribute('aria-expanded', 'true')
  await expect(ids(latest)).toHaveText([...blockers, 'SIB-13'])
  await expect(latest.locator('.flat-row').filter({ hasText: 'SIB-14' })).toContainText('成员 #99')
  await button(previous, '未分配 1 条').click()
  await expect(ids(previous)).toHaveText(['SIB-16'])
  await unassigned.press('Space')
  await expect(open).toHaveAttribute('aria-expanded', 'false')
  await expect(unassigned).toHaveAttribute('aria-expanded', 'true')
  await expect(ids(latest)).toHaveText(['SIB-12', 'SIB-13'])

  const row = latest.getByRole('button', { name: /SIB-12/ })
  await row.press('Enter')
  await expect(page.locator('.issue-title')).toHaveText('上传重试')
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
  await unassigned.press('Enter')
  await expect(unassigned).toHaveAttribute('aria-expanded', 'false')
  await expect(ids(latest)).toHaveText(blockers)
  await expect(ids(previous)).toHaveText(['SIB-16'])
})

test('sync updates the expanded scope, including zero matches, version moves and project fallback', async ({ page }) => {
  const data = await start(page)
  const latest = release(page, 'v2.5.0')
  const issue = (id: number) => data.issues.find((item) => item.id === id)!
  await button(latest, '未分配 2 条').click()
  issue(12).owner = 1
  issue(13).state = 3
  await refresh(page)
  await expect(button(latest, '未分配 0 条')).toHaveAttribute('aria-expanded', 'true')
  await expect(ids(latest)).toHaveCount(0)
  await expect(latest.getByRole('status')).toContainText('所有未关闭缺陷均已分配')

  issue(16).version = 0
  await refresh(page)
  await expect(button(latest, '未分配 1 条')).toHaveAttribute('aria-expanded', 'true')
  await expect(ids(latest)).toHaveText(['SIB-16'])
  await expect(release(page, 'v2.4.1')).toContainText('暂无缺陷记录')

  data.projects = data.projects.filter((p) => p.id === 2)
  data.issues = [issue(18)]
  await refresh(page)
  await expect(ids(latest)).toHaveText(['SIB-18'])
  await expect(button(latest, '未分配 1 条')).toHaveAttribute('aria-expanded', 'false')
  await expect(latest.locator('summary')).toBeVisible()
})

test('verification, closed and all keep their version-specific navigation', async ({ page }) => {
  await start(page)
  const latest = release(page, 'v2.5.0')
  const results = page.locator('tbody .col-id')
  await button(latest, '未关闭 4 条').click()
  await button(latest, '待验证 1 条').click()
  await expect(results).toHaveText(['SIB-12'])
  await button(page, '版本风险').click()
  await latest.getByRole('button', { name: /^已关闭/ }).click()
  await expect(results).toHaveText(['SIB-15'])
  await button(page, '版本风险').click()
  await button(latest, '全部 5 条').click()
  await expect(results).toHaveCount(5)
  await expect(results.filter({ hasText: 'SIB-15' })).toBeVisible()
})

test('narrow screens keep the toggles and long issue rows usable', async ({ page }) => {
  await start(page)
  await page.setViewportSize({ width: 320, height: 740 })
  const latest = release(page, 'v2.5.0')
  await button(latest, '未分配 2 条').click()
  await page.evaluate(() => document.fonts.ready)
  await expect(button(latest, '未关闭 4 条')).toBeInViewport({ ratio: 1 })
  await expect(latest.locator('.flat-row .person')).toHaveText(['未分配', '未分配'])
  expect(await latest.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await latest.getByRole('button', { name: /SIB-13/ }).click()
  await expect(page.locator('.issue-title')).toHaveText(longTitle)
})
