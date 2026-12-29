import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const option = (page: Page, text: string) => page.locator('.popup .menu-item').filter({ hasText: text })
const people = (page: Page) => page.locator('.popup .person .truncate')

test.beforeEach(async ({ page }) => {
  const updated = Date.now() - 60_000
  const issue = {
    project: 1, reporter: 1, state: 3, priority: 1, module: 0, version: 0, environment: 0,
    description: '', tags: [], followers: [], created: updated, updated, history: [], rev: 1,
  }
  const data: Workspace = {
    actor: 1,
    seen: { 1: updated },
    projects: [{ id: 1, name: '客户端' }, { id: 2, name: '数据中心' }],
    members: [
      { id: 1, name: '吴丽', role: '项目管理员' },
      { id: 2, name: '陈良', role: '开发工程师', projects: [2] },
      { id: 3, name: '林航', role: '开发工程师', projects: [2] },
      { id: 4, name: '方宁', role: '测试工程师', projects: [1] },
      { id: 5, name: '周文', role: '观察员', projects: [1] },
    ],
    issues: [
      { ...issue, id: 21, title: '报表延迟', owner: 3, project: 2 },
      { ...issue, id: 15, title: '退款失败', owner: 2 },
      { ...issue, id: 14, title: '订单重复', owner: 2, priority: 2 },
      { ...issue, id: 13, title: '历史记录', owner: 99 },
      { ...issue, id: 12, title: '支付超时', owner: 1, state: 1 },
      { ...issue, id: 11, title: '登录异常', owner: 0, state: 0 },
    ],
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'owners', ...data } })
    if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    return route.abort()
  })
  await page.goto('/')
})

test('former owners are scoped to project issues and can be combined with other filters or cleared', async ({ page }) => {
  const ids = page.locator('tbody .col-id')
  const filters = page.locator('.filters')
  const owner = filters.getByRole('button', { name: '负责人' })
  await owner.click()
  await expect(people(page)).toHaveText(['未分配', '吴丽', '方宁', '周文', '前成员 #2', '前成员 #99'])
  await option(page, '前成员 #2').click()
  await expect(ids).toHaveText(['SIB-15', 'SIB-14'])
  await expect(page.locator('.applied')).toContainText('前成员 #2')
  await filters.getByRole('button', { name: '优先级' }).click()
  await option(page, 'P1').click()
  await expect(ids).toHaveText(['SIB-15'])

  await owner.click()
  await expect(option(page, '前成员 #2')).toHaveAttribute('aria-pressed', 'true')
  await option(page, '全部负责人').click()
  await expect(ids).toHaveText(['SIB-15', 'SIB-13', 'SIB-12', 'SIB-11'])
  await owner.click()
  await option(page, '前成员 #99').click()
  await expect(ids).toHaveText(['SIB-13'])
  await button(page, '清空筛选').click()
  await expect(ids).toHaveCount(5)
  await owner.click()
  await option(page, '未分配').click()
  await expect(ids).toHaveText(['SIB-11'])
})

test('former owners remain visible on closed issues but cannot be assigned individually or in bulk', async ({ page }) => {
  const assignable = ['未分配', '吴丽', '方宁']
  const quick = button(page, 'SIB-15 负责人')
  await expect(quick).toContainText('前成员 #2')
  await quick.click()
  await expect(people(page)).toHaveText(assignable)
  await page.keyboard.press('Escape')

  await page.getByLabel('选择 SIB-15').check()
  await page.getByLabel('选择 SIB-12').check()
  await button(page, '批量修改负责人').click()
  await expect(people(page)).toHaveText(['吴丽', '方宁'])
  await page.keyboard.press('Escape')
  await button(page, '取消选择').click()

  await button(page, '退款失败').click()
  await page.locator('.properties button[aria-label=负责人]').click()
  await expect(people(page)).toHaveText(assignable)
  await page.keyboard.press('Escape')
  await button(page, '编辑缺陷').click()
  await page.locator('.form-grid button[aria-label=负责人]').click()
  await expect(people(page)).toHaveText(assignable)
})
