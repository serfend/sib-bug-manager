import { expect, test } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

test('overview keeps duplicate titles distinguishable and opens the selected issue at narrow widths', async ({ page }) => {
  const updated = Date.now() - 60_000
  const longTitle = '离线同步失败，批次编号' + 'AB12345678'.repeat(6)
  const longName = '林明远（客户端与兼容性测试组）'
  const issue = {
    project: 1, title: '登录超时', owner: 0, reporter: 1, state: 0, priority: 1, version: 0,
    module: 0, environment: 0, description: '', tags: [], followers: [], history: [], rev: 1,
    created: updated - 86400000, updated,
  }
  const data: Workspace = {
    actor: 1,
    seen: { 1: updated },
    projects: [{ id: 1, name: '客户端' }, { id: 2, name: '移动端', parentId: 1 }],
    members: [
      { id: 1, name: '林航', role: '项目管理员' },
      { id: 2, name: '林晓', role: '开发工程师', projects: [1] },
      { id: 3, name: longName, role: '测试工程师', projects: [1] },
    ],
    issues: [
      { ...issue, id: 26, priority: 2 },
      { ...issue, id: 25, priority: 0, state: 3 },
      { ...issue, id: 24, title: '上传中断' },
      { ...issue, id: 23, title: longTitle, owner: 3, updated: updated - 1000 },
      { ...issue, id: 22, priority: 0, owner: 2, state: 2, updated: updated - 3000 },
      { ...issue, id: 21, priority: 0, owner: 1, state: 1, updated: updated - 2000 },
    ],
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'overview', ...data } })
    return route.abort()
  })
  await page.goto('/')
  await page.getByRole('button', { name: '项目概览', exact: true }).click()
  const rows = page.locator('.overview-issue')
  const title = rows.getByText(longTitle, { exact: true })
  const owner = rows.getByText(longName, { exact: true })
  await expect(rows.locator('strong')).toHaveText(['登录超时', '登录超时', '上传中断', longTitle])

  for (const width of [1440, 768, 360, 320]) {
    await page.setViewportSize({ width, height: 740 })
    await page.evaluate(() => document.fonts.ready)
    await expect(rows.locator('.dim:visible')).toHaveText(['SIB-21', 'SIB-22', 'SIB-24', 'SIB-23'])
    await expect(rows.locator('.person .truncate:visible')).toHaveText(['林航', '林晓', '未分配', longName])
    await expect(rows.locator('.priority:visible')).toHaveText(['P0', 'P0', 'P1', 'P1'])
    await expect(rows.locator('.status:visible')).toHaveText(['处理中', '待验证', '待处理', '待处理'])
    await expect(page.locator('.flat-row').filter({ hasText: '移动端' })).toHaveCSS('display', 'flex')
    const overflow = await page.locator('main, .secondary, .overview-issue, .overview-issue .person')
      .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.className))
    expect(overflow, String(width)).toEqual([])
    if (width > 700) {
      await expect(rows.first()).toHaveCSS('display', 'flex')
      await expect(title).toHaveCSS('white-space', 'nowrap')
    } else {
      const wrapped = await title.evaluate((el) =>
        el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) &&
        el.scrollHeight === el.clientHeight && el.scrollWidth === el.clientWidth,
      )
      expect(wrapped, String(width)).toBe(true)
      await expect(owner).toHaveAttribute('title', longName)
      await expect(owner).toHaveCSS('text-overflow', 'ellipsis')
      expect(await owner.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    }
  }

  await page.getByRole('button', { name: /SIB-22/ }).click()
  await expect(page.getByRole('dialog', { name: /SIB-22/ }).locator('.issue-title')).toHaveText('登录超时')
})
