import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function launch(page: Page, gsx = true) {
  const now = Date.now(), hour = 3600000
  const profile = gsx ? { defectProfile: 'gsx' as const } : {}
  const base = {
    ...profile, project: 1, owner: 1, reporter: 1, description: '', priority: 1, module: 0, version: 0,
    environment: 0, tags: [], followers: [], created: now - 10 * hour, updated: now, rev: 1,
  }
  const data: Workspace = {
    actor: 1, seen: { 1: now },
    projects: [{ id: 1, name: '客户端', ...profile }],
    members: [{ id: 1, name: '吴丽', role: '项目管理员' }],
    issues: [
      { ...base, id: 1, title: '蓝牙断连', state: 1, department: gsx ? '软件研发' : undefined,
        history: [{ user: 1, time: now - 8 * hour, fromState: 0, toState: 1, action: '开始处理' }] },
      { ...base, id: 2, title: '=检查信号', state: 0, history: [], priority: 0,
        department: gsx ? '电子研发' : undefined },
      { ...base, id: 3, title: '功耗过高', state: 0, history: [], created: now - hour },
    ],
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'response', ...data } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    return route.abort()
  })
  await page.goto('/')
  await button(page, '响应效率').click()
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 客户端')
  await expect(page.locator('.re-indicators strong')).toHaveText(['3', '2小时', '50%', '1', '—'])
}

async function csv(page: Page, command: string) {
  const download = page.waitForEvent('download')
  await button(page, command).click()
  return readFile(await (await download).path(), 'utf8')
}

test('response dashboard drills into source issues, updates targets and exports the current scope', async ({ page }) => {
  await launch(page)
  const summary = await csv(page, '导出统计')
  expect(summary).toContain('"合计","3","1","2","1","0","240","1","2","50%"')
  await button(page, '1–4 小时，1 条').click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await button(page, '蓝牙断连').click()
  await expect(page.locator('.issue-title')).toHaveText('蓝牙断连')
  await button(page, '关闭').click()
  await button(page, '返回统计').click()
  await button(page, '电子研发 超时未响应 1').click()
  const details = await csv(page, '导出明细')
  expect(details).toContain('"SIB-2","\'=检查信号","电子研发"')
  expect(details).not.toContain('SIB-1')
  await button(page, '返回统计').click()
  await button(page, '响应目标').click()
  await button(page, '12 小时').click()
  await expect(page.locator('.re-indicators strong')).toHaveText(['3', '2小时', '100%', '0', '—'])
  await button(page, '达标率').click()
  await expect(page.locator('.re-bars button').first()).toContainText('软件研发100%')
  const department = page.getByRole('combobox', { name: '处理部门' })
  await department.click()
  await page.getByRole('option', { name: '未设置部门' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await department.click()
  await page.getByRole('option', { name: '全部部门' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(3)
  await department.fill('软件')
  await department.press('Enter')
  await expect(department).toHaveValue('软件研发')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await button(page, '筛选优先级').click()
  await button(page, 'P0 最高').click()
  await expect(page.getByText('当前筛选条件下没有缺陷')).toBeVisible()
  await button(page, '清除统计筛选').click()
  await expect(page.locator('tbody tr')).toHaveCount(3)
})

test('ordinary projects support local department grouping on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await launch(page, false)
  await button(page, '部门设置').click()
  await page.getByPlaceholder('未设置部门').fill('服务端')
  await button(page, '保存设置').click()
  await page.reload()
  await button(page, '响应效率').click()
  await button(page, '服务端 待响应 2').click()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await button(page, '返回统计').click()
  await page.getByRole('group', { name: '项目缺陷范围' }).getByRole('button', { name: /^全部/ }).click()
  await expect(page.getByLabel('搜索缺陷', { exact: true })).toBeVisible()
})
