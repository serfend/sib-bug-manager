import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const search = (page: Page) => page.getByLabel('搜索缺陷')
const metric = (page: Page, name: string) => page.locator('.metric').filter({ hasText: name })
const counts = (page: Page) => page.locator('.metric b')

async function filter(page: Page, name: string, value: string) {
  await page.locator('.filters').getByRole('button', { name }).click()
  await page.locator('.popup .menu-item').filter({ hasText: value }).click()
}

test.beforeEach(async ({ page }) => {
  const updated = Date.now() - 60_000
  const issue = {
    project: 1,
    owner: 1,
    reporter: 1,
    description: '',
    priority: 1,
    module: 0,
    version: 0,
    environment: 0,
    tags: [0],
    followers: [],
    created: updated - 20 * 86400000,
    updated,
    history: [],
    rev: 1,
  }
  const data: Workspace = {
    actor: 1,
    seen: { 1: updated },
    projects: [{ id: 1, name: '客户端' }],
    members: [
      { id: 1, name: '吴丽', role: '项目管理员' },
      { id: 2, name: '林航', role: '开发工程师', projects: [1] },
    ],
    issues: [
      { ...issue, id: 17, title: '退款提醒', state: 1 },
      { ...issue, id: 16, title: '退款金额', state: 2, owner: 2 },
      { ...issue, id: 15, title: '退款失败', state: 0 },
      { ...issue, id: 14, title: '退款重复', state: 3, tags: [] },
      { ...issue, id: 13, title: '退款时限', state: 2, priority: 2 },
      {
        ...issue,
        id: 12,
        title: '支付重试',
        state: 1,
        owner: 2,
        history: [{ user: 2, time: updated, fromState: 0, toState: 1 }],
      },
      { ...issue, id: 11, title: '支付超时', state: 0 },
    ],
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'metrics', ...data } })
    return route.abort()
  })
  await page.goto('/')
})

test('status cards and trends stay scoped to the search while toggling or switching states', async ({ page }) => {
  const ids = page.locator('tbody .col-id')
  const pending = metric(page, '待处理')
  await search(page).fill('支付')
  await page.locator('th.col-id button').click()
  await expect(ids).toHaveText(['SIB-11', 'SIB-12'])
  await expect(counts(page)).toHaveText(['2', '1', '1', '0', '0', '0'])

  await pending.click()
  await expect(ids).toHaveText(['SIB-11'])
  await expect(pending).toHaveAttribute('aria-pressed', 'true')
  await expect(counts(page)).toHaveText(['2', '1', '1', '0', '0', '0'])
  // Both matching issues were pending at the start of the trend window.
  await pending.locator('.spark').hover({ position: { x: 1, y: 10 } })
  await expect(pending.getByRole('tooltip')).toContainText('· 2 条')
  await pending.click()
  await expect(search(page)).toHaveValue('支付')
  await expect(ids).toHaveText(['SIB-11', 'SIB-12'])
  await expect(pending).toHaveAttribute('aria-pressed', 'false')

  await metric(page, '已关闭').click()
  await expect(page.locator('.list-frame .empty')).toHaveText('暂无符合条件的缺陷')
  await expect(counts(page)).toHaveText(['2', '1', '1', '0', '0', '0'])
  await metric(page, '处理中').click()
  await expect(ids).toHaveText(['SIB-12'])
  await metric(page, '缺陷总数').click()
  await expect(search(page)).toHaveValue('支付')
  await expect(page.locator('th.col-id')).toHaveAttribute('aria-sort', 'ascending')
  await expect(ids).toHaveText(['SIB-11', 'SIB-12'])
})

test('board metrics retain the tag and combined filters until explicitly cleared', async ({ page }) => {
  await page.getByRole('button', { name: '标签筛选' }).click()
  await page.getByRole('button', { name: '线上问题', exact: true }).click()
  await page.getByRole('button', { name: '看板', exact: true }).click()
  await search(page).fill('退款')
  await filter(page, '优先级', 'P1')
  await filter(page, '负责人', '吴丽')
  const titles = page.locator('.board button strong')
  await expect(counts(page)).toHaveText(['2', '1', '1', '0', '0', '0'])
  await metric(page, '处理中').click()
  await expect(titles).toHaveText(['退款提醒'])
  await metric(page, '处理中').click()
  await expect(titles).toHaveText(['退款失败', '退款提醒'])
  await metric(page, '待验证').click()
  await expect(page.locator('.board .empty')).toHaveCount(5)
  await expect(counts(page)).toHaveText(['2', '1', '1', '0', '0', '0'])
  await metric(page, '缺陷总数').click()
  await expect(page.locator('h1')).toHaveText('线上问题')
  await expect(search(page)).toHaveValue('退款')
  await expect(titles).toHaveText(['退款失败', '退款提醒'])

  await metric(page, '待处理').click()
  await page.getByRole('button', { name: '清空筛选' }).click()
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 客户端')
  await expect(search(page)).toHaveValue('')
  await expect(page.locator('.applied')).toHaveCount(0)
  await expect(titles).toHaveCount(7)
  await expect(counts(page)).toHaveText(['7', '2', '2', '2', '1', '0'])
})

test('personal scope survives total clicks, including when the search has no matches', async ({ page }) => {
  await page.locator('.issue-scopes button').filter({ hasText: '我负责的' }).click()
  await search(page).fill('支付')
  await expect(counts(page)).toHaveText(['1', '1', '0', '0', '0', '0'])
  await metric(page, '处理中').click()
  await expect(page.locator('tbody tr')).toHaveCount(0)
  await metric(page, '缺陷总数').click()
  await expect(page.locator('h1')).toHaveText('我负责的')
  await expect(page.locator('tbody .col-id')).toHaveText(['SIB-11'])
  await search(page).fill('无匹配记录')
  await metric(page, '待处理').click()
  await metric(page, '缺陷总数').click()
  await expect(search(page)).toHaveValue('无匹配记录')
  await expect(counts(page)).toHaveText(['0', '0', '0', '0', '0', '0'])
  await expect(page.locator('tbody tr')).toHaveCount(0)
})
