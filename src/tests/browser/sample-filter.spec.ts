import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function choose(page: Page, field: '样品是否变更' | '验证类型', value: string) {
  await button(page, '更多筛选').click()
  await button(page, field).click()
  await page.getByRole('dialog', { name: field }).getByRole('button', { name: value, exact: true }).click()
  await button(page, '应用筛选').click()
}

test.beforeEach(async ({ page }) => {
  const updated = Date.now() - 60_000
  const issue = {
    project: 1, reporter: 1, owner: 1, state: 0, priority: 1, module: 0, version: 0, environment: 0,
    description: '', tags: [], followers: [], created: updated, updated, history: [], rev: 1,
  }
  const data: Workspace = {
    actor: 1,
    seen: { 1: updated },
    projects: [{ id: 1, name: '样品复核' }],
    members: [{ id: 1, name: '吴丽', role: '项目管理员' }],
    issues: [
      { ...issue, id: 17, title: '批号异常', sampleChange: { changed: true, content: '更换批次', verification: 'both' } },
      { ...issue, id: 16, title: '浓度异常', state: 2, sampleChange: { changed: true, content: '调整浓度', verification: 'both' } },
      { ...issue, id: 15, title: '材料异常', sampleChange: { changed: true, content: '更换材料', verification: 'inVivo' } },
      { ...issue, id: 14, title: '原样复核', sampleChange: { changed: false, verification: 'inVitro' } },
      { ...issue, id: 13, title: '沿用样品', sampleChange: { changed: false } },
      { ...issue, id: 12, title: '只填验证', sampleChange: { verification: 'both' } },
      { ...issue, id: 11, title: '历史记录' },
    ],
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'samples', ...data } })
    if (path.endsWith('/changes')) return route.fulfill({ json: { result: 0 } })
    return route.abort()
  })
  await page.goto('/')
})

test('missing sample choices are independent and never imply an explicit no', async ({ page }) => {
  const ids = page.locator('tbody .col-id')
  await choose(page, '样品是否变更', '未注明')
  await expect(ids).toHaveText(['SIB-12', 'SIB-11'])
  await choose(page, '验证类型', '未注明')
  await expect(ids).toHaveText(['SIB-11'])
  await choose(page, '样品是否变更', '否')
  await expect(ids).toHaveText(['SIB-13'])
  await choose(page, '样品是否变更', '全部样品是否变更')
  await expect(ids).toHaveText(['SIB-13', 'SIB-11'])
  await choose(page, '验证类型', '全部验证类型')
  await expect(page.locator('.applied')).toHaveCount(0)
  await expect(ids).toHaveCount(7)
})

test('verification is exact and sample filters never enter a quick edit', async ({ page }) => {
  const ids = page.locator('tbody .col-id')
  await choose(page, '验证类型', '体内')
  await expect(ids).toHaveText(['SIB-15'])
  await choose(page, '验证类型', '体外')
  await expect(ids).toHaveText(['SIB-14'])
  await choose(page, '验证类型', '体内和体外')
  await expect(ids).toHaveText(['SIB-17', 'SIB-16', 'SIB-12'])
  await choose(page, '样品是否变更', '是')
  await page.getByLabel('搜索缺陷').fill('#12')
  await expect(ids).toHaveCount(0)
  await expect(button(page, '导出')).toBeDisabled()
  await page.getByLabel('搜索缺陷').fill('#17')
  await expect(ids).toHaveText(['SIB-17'])
  await button(page, 'SIB-17 所属模块').click()
  const edit = page.waitForRequest('**/team/api/changes')
  await button(page, '用户中心').click()
  expect((await edit).postDataJSON().fields).toEqual({ module: 1 })
})

test('saved sample criteria scope the list, board, status metrics and CSV together', async ({ page }) => {
  await page.getByLabel('选择 SIB-17').check()
  await button(page, '更多筛选').click()
  await button(page, '样品是否变更').click()
  await button(page, '是').click()
  await button(page, '验证类型').click()
  await button(page, '体内和体外').click()
  await expect(page.getByLabel('选择 SIB-17')).toBeChecked()
  await button(page, '应用筛选').click()
  await expect(page.locator('tbody .col-id')).toHaveText(['SIB-17', 'SIB-16'])
  await expect(button(page, '导出')).toHaveAttribute('title', '导出 2 条缺陷为 CSV')
  await expect(button(page, '更多筛选')).toContainText('2')
  await button(page, '看板').click()
  await button(page, '自定义视图').click()
  await button(page, '保存为新视图').click()
  const criteria = ['样品是否变更：是', '验证类型：体内和体外']
  await expect(page.locator('.view-criteria > span')).toHaveText(criteria)
  await page.getByLabel('视图名称').fill('双重验证')
  await button(page, '保存').click()
  await expect(button(page, '自定义视图')).toHaveAttribute('title', '双重验证')
  await page.reload()
  await button(page, '自定义视图').click()
  await button(page, '双重验证').click()
  await expect(page.locator('.applied button:not(.link)')).toHaveText(criteria)
  const titles = page.locator('.board button strong')
  await expect(titles).toHaveText(['批号异常', '浓度异常'])
  await page.locator('.metric').filter({ hasText: '待验证' }).click()
  await expect(titles).toHaveText(['浓度异常'])
  await expect(page.locator('.metric b')).toHaveText(['2', '1', '0', '1', '0', '0'])
  await page.locator('.metric').filter({ hasText: '缺陷总数' }).click()
  await expect(titles).toHaveText(['批号异常', '浓度异常'])
  const downloaded = page.waitForEvent('download')
  await button(page, '导出').click()
  const csv = await readFile(await (await downloaded).path(), 'utf8')
  const [, ...rows] = csv.trim().split('\r\n')
  expect(rows.map((row) => row.split(',')[0])).toEqual(['"SIB-17"', '"SIB-16"'])
  expect(rows[0]).toContain('"是","更换批次","体内和体外"')
  expect(rows[1]).toContain('"是","调整浓度","体内和体外"')
  await page.locator('.applied button').filter({ hasText: criteria[0] }).click()
  await expect(titles).toHaveCount(3)
  await expect(button(page, '自定义视图')).toHaveAttribute('title', '双重验证（未保存）')
  await button(page, '清空筛选').click()
  await expect(titles).toHaveCount(7)
})

test('both sample menus and applied criteria fit a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await choose(page, '样品是否变更', '是')
  await choose(page, '验证类型', '体内和体外')
  await button(page, '更多筛选').click()
  await button(page, '验证类型').click()
  const choice = button(page, '体内和体外')
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => document.fonts.ready)
  await expect(choice).toBeInViewport({ ratio: 1 })
  const overflow = await page.locator('main, .popup, .more-panel label, .more-panel button, .applied, .applied button')
    .evaluateAll((nodes) => nodes.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.className))
  expect(overflow).toEqual([])
  await button(page, '全部验证类型').click()
  await button(page, '应用筛选').click()
  await expect(page.locator('.applied')).toContainText('样品是否变更：是')
  await expect(page.locator('tbody tr')).toHaveCount(3)
})
