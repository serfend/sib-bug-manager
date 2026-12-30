import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const option = (page: Page, text: string) => page.locator('.popup .menu-item').filter({ hasText: text })
const longName = '吴丽（客户端与数据平台联合验收小组）'

async function reporters(page: Page) {
  await button(page, '更多筛选').click()
  await button(page, '创建人').click()
}

test.beforeEach(async ({ page }) => {
  const updated = Date.now() - 60_000
  const issue = {
    project: 1, owner: 1, state: 0, priority: 1, module: 0, version: 0, environment: 0,
    description: '', tags: [], followers: [], created: updated, updated, history: [], rev: 1,
  }
  const data: Workspace = {
    actor: 1,
    seen: { 1: updated },
    projects: [{ id: 1, name: '客户端' }, { id: 2, name: '数据中心' }],
    members: [
      { id: 1, name: longName, role: '项目管理员' },
      { id: 2, name: '陈良', role: '开发工程师', projects: [2] },
      { id: 3, name: '林航', role: '开发工程师', projects: [2] },
      { id: 4, name: '方宁', role: '测试工程师', projects: [1] },
    ],
    issues: [
      { ...issue, id: 21, title: '报表延迟', reporter: 3, project: 2 },
      { ...issue, id: 14, title: '历史记录', reporter: 99 },
      { ...issue, id: 13, title: '订单重复', reporter: 1 },
      { ...issue, id: 12, title: '退款失败', reporter: 2, priority: 2, state: 3, owner: 2 },
      { ...issue, id: 11, title: '支付超时', reporter: 2 },
    ],
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'reporters', ...data } })
    return route.abort()
  })
  await page.goto('/')
})

test('only actual project reporters are offered, including departed and missing directory members', async ({ page }) => {
  const ids = page.locator('tbody .col-id')
  const search = page.getByLabel('搜索缺陷')
  await reporters(page)
  await expect(page.locator('.popup .menu-item')).toHaveCount(4)
  for (const name of ['全部创建人', '吴丽', '陈良', '前成员 #99']) {
    await expect(option(page, name)).toHaveCount(1)
  }
  await option(page, '前成员 #99').click()
  await button(page, '应用筛选').click()
  await expect(ids).toHaveText(['SIB-14'])
  await reporters(page)
  await option(page, '陈良').click()
  await button(page, '应用筛选').click()
  await expect(ids).toHaveText(['SIB-12', 'SIB-11'])
  await expect(button(page, 'SIB-12 负责人')).toContainText('前成员 #2')
  await expect(page.locator('.applied')).toContainText('陈良')
  await page.locator('.filters').getByRole('button', { name: '优先级' }).click()
  await option(page, 'P1').click()
  await expect(ids).toHaveText(['SIB-11'])
  await search.fill('SIB-11')
  await expect(ids).toHaveText(['SIB-11'])
  await search.fill('SIB-12')
  await expect(ids).toHaveCount(0)
  await search.fill('#13')
  await expect(ids).toHaveCount(0)
  await reporters(page)
  await expect(option(page, '陈良')).toHaveAttribute('aria-pressed', 'true')
  await option(page, '全部创建人').click()
  await button(page, '应用筛选').click()
  await expect(ids).toHaveText(['SIB-13'])
  await expect(search).toHaveValue('#13')
  await expect(page.locator('.applied')).toContainText('P1')
})

test('a narrow reporter menu shows the full name even beside the selection mark', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await reporters(page)
  const choice = option(page, longName)
  await choice.click()
  await button(page, '应用筛选').click()
  await reporters(page)
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => document.fonts.ready)
  const label = choice.locator('.person .truncate')
  expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
  await expect(choice).toBeInViewport({ ratio: 1 })
})

test('saved reporter scope drives board, metrics and CSV until the chip is removed', async ({ page }) => {
  await reporters(page)
  await option(page, '陈良').click()
  await button(page, '应用筛选').click()
  await button(page, '看板').click()
  await button(page, '自定义视图').click()
  await button(page, '保存为新视图').click()
  await expect(page.locator('.view-criteria')).toContainText('陈良')
  await page.getByLabel('视图名称').fill('历史分诊')
  await button(page, '保存').click()
  await expect(button(page, '自定义视图')).toHaveAttribute('title', '历史分诊')
  await page.reload()
  await button(page, '自定义视图').click()
  await button(page, '历史分诊').click()
  const titles = page.locator('.board button strong')
  await expect(titles).toHaveText(['支付超时', '退款失败'])
  await expect(page.locator('.metric b')).toHaveText(['2', '1', '0', '0', '1', '0'])
  const downloaded = page.waitForEvent('download')
  await button(page, '导出').click()
  const csv = await readFile(await (await downloaded).path(), 'utf8')
  const [header, ...rows] = csv.trim().split('\r\n').map((line) => line.split(','))
  expect(rows.map((row) => row[0])).toEqual(['"SIB-12"', '"SIB-11"'])
  const reporter = header.indexOf('"创建人"')
  expect(rows.map((row) => row[reporter])).toEqual(['"陈良"', '"陈良"'])
  await page.locator('.applied button').filter({ hasText: '创建人' }).click()
  await expect(titles).toHaveCount(4)
  await expect(button(page, '自定义视图')).toHaveAttribute('title', '历史分诊（未保存）')
})
