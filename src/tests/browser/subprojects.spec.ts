import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'
import { api, login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const parent = (page: Page) => page.getByRole('combobox', { name: '上级项目' })

async function change(page: Page, data: object) {
  const response = await page.request.post(api + 'changes', { data })
  expect(response.ok()).toBeTruthy()
  return (await response.json()).result as number
}

test('create, open and detach a subproject without mixing issue scopes', async ({ page }) => {
  await login(page)
  const root = await change(page, { kind: 'project', name: '设备验证' })
  await page.goto('/')
  const current = button(page, '切换项目')
  const crumbs = page.locator('.crumbs')
  await current.click()
  await button(page, '设备验证').click()
  await button(page, '项目概览').click()
  await button(page, '新建子项目').click()
  await expect(parent(page)).toHaveValue(String(root))
  await page.getByLabel('项目名称').fill('输出稳定性')
  await button(page, '创建子项目').click()
  await expect(current).toHaveText('输出稳定性')
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 输出稳定性')
  await button(page, '新建缺陷').click()
  await page.getByPlaceholder('简要描述遇到的问题').fill('子项目独有记录')
  await button(page, '创建缺陷').click()
  await expect(page.locator('.issue-title')).toHaveText('子项目独有记录')
  await button(page, '关闭').click()
  await page.reload()
  await expect(crumbs.locator('button')).toHaveText(['设备验证', '输出稳定性'])
  await crumbs.getByText('设备验证').click()
  await expect(page.locator('h1')).toHaveText('项目总览 · 设备验证')
  await expect(page.locator('.metric b').first()).toHaveText('0')
  const row = page.locator('.flat-row').filter({ hasText: '输出稳定性' })
  await expect(row).toContainText('未关闭 1')
  await expect(row).toContainText('共 1 条')
  await button(page, '成员与设置').click()
  await button(page, '项目设置').click()
  await expect(parent(page).locator('option').filter({ hasText: /设备验证|输出稳定性/ })).toHaveCount(0)
  await button(page, '取消').click()
  await page.setViewportSize({ width: 320, height: 740 })
  await expect(row.getByText('共 1 条')).toBeVisible()
  await row.click()
  await expect(button(page, '子项目独有记录')).toBeVisible()
  await expect(page.locator('.topbar')).toBeInViewport()
  expect(await page.locator('.topbar').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await button(page, '展开导航').click()
  await button(page, '项目设置').click()
  await parent(page).selectOption('')
  await button(page, '保存').click()
  await expect(crumbs.locator('button')).toHaveText(['输出稳定性'])
  await expect(button(page, '子项目独有记录')).toBeVisible()
})

test('moving a project in another window requires confirmation and preserves the local draft', async ({ page }) => {
  await login(page)
  const project = await change(page, { kind: 'project', name: '并发归属测试', parentId: 1 })
  await page.goto('/')
  await button(page, '切换项目').click()
  await button(page, '并发归属测试').click()
  await button(page, '成员与设置').click()
  await button(page, '项目设置').click()
  await page.getByLabel('项目名称').fill('保留移动草稿')
  await parent(page).selectOption('')
  await change(page, { kind: 'rename', name: '并发归属测试', project, parentId: 2, baseParentId: 1 })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('alert')).toContainText('上级项目已变更')
  await expect(button(page, '保存')).toBeDisabled()
  await button(page, '确认最新设置').click()
  await expect(parent(page)).toHaveValue('')
  await expect(page.getByLabel('项目名称')).toHaveValue('保留移动草稿')
  await button(page, '保存').click()
  await expect(page.locator('.crumbs button')).toHaveText(['保留移动草稿'])
})

test('compare direct children by their own workflow and drill into a state without losing the sort', async ({ page }) => {
  const now = Date.now()
  function issue(id: number, project: number, state: number) {
    return {
      id, project, state, title: '记录 ' + id, description: '', priority: 2, owner: 1, reporter: 1,
      module: 0, version: 0, environment: 0, tags: [], followers: [], history: [], created: now, updated: now, rev: 1,
    }
  }
  const data: Workspace = {
    actor: 1, seen: { 1: now }, members: [{ id: 1, name: '吴丽', role: '项目管理员' }],
    projects: [
      { id: 1, name: '设备验证' },
      { id: 2, name: '样机试产', parentId: 1 },
      { id: 3, name: '现场升级', parentId: 1, workflow: 'kanban' },
      { id: 4, name: '54芯片变更', parentId: 1, workflow: 'waterfall' },
      { id: 5, name: '温升测试', parentId: 4 },
    ],
    issues: [
      issue(1, 1, 0), issue(2, 3, 3), issue(3, 3, 6), issue(4, 4, 5), issue(5, 4, 0),
      { ...issue(6, 4, 5), duplicateOf: 4 }, issue(7, 4, 3), issue(8, 5, 0),
    ],
  }
  await page.route('**/team/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'children', ...data } })
    return route.abort()
  })
  await page.goto('/')
  await button(page, '项目概览').click()
  const list = page.getByRole('region', { name: '直属子项目' })
  const rows = list.getByRole('group')
  const chip = list.getByRole('group', { name: '54芯片变更' })
  const site = list.getByRole('group', { name: '现场升级' })
  await expect(page.locator('.metric b').first()).toHaveText('1')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('暂无缺陷')
  await expect(site).toContainText('未发布 1')
  await expect(site).toContainText('发布率 50%')
  await expect(site.getByRole('button', { name: '挂起 1' })).toBeVisible()
  await expect(chip).toContainText('共 3 条')
  await expect(chip).toContainText('未关闭 2')
  await expect(chip).toContainText('关闭率 33.3%')
  await button(page, '未完成优先').click()
  await expect(rows.first()).toContainText('54芯片变更')
  await chip.getByRole('button', { name: '已发布 1' }).press('Enter')
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 54芯片变更')
  await expect(page.locator('tbody .col-id')).toHaveText(['SIB-4'])
  await button(page, '返回项目概览').click()
  await expect(rows.first()).toContainText('54芯片变更')
  await chip.getByRole('button', { name: '新提交 1' }).locator('i').click()
  await expect(page.locator('tbody .col-id')).toHaveText(['SIB-5'])
  await button(page, '返回项目概览').click()
  await page.setViewportSize({ width: 320, height: 740 })
  expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await site.getByRole('button', { name: '已发布 1' }).click()
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 现场升级')
  await expect(page.locator('.metric.active')).toContainText('已发布')
  await expect(page.locator('tbody .col-id')).toHaveText(['SIB-2'])
})
