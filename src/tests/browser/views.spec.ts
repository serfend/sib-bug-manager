import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { api, createIssue, login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const option = (page: Page, text: string) => page.locator('.popup .menu-item').filter({ hasText: text })
const search = (page: Page) => page.getByPlaceholder('搜索缺陷标题或编号')
const views = (page: Page) => button(page, '自定义视图')

async function save(page: Page, name: string) {
  await views(page).click()
  await button(page, '保存为新视图').click()
  await page.getByLabel('视图名称').fill(name)
  await button(page, '保存').click()
  await expect(views(page)).toHaveAttribute('title', name.trim())
}

async function apply(page: Page, name: string) {
  await views(page).click()
  await page.locator('.view-menu').getByRole('button', { name, exact: true }).click()
}

async function filter(page: Page, field: string, value: string) {
  await page.locator('.filters').getByRole('button', { name: field }).click()
  await option(page, value).click()
}

test.beforeEach(async ({ page }) => {
  const owner = await login(page)
  await createIssue(page, '分诊记录', { owner, priority: 1, tags: [0] })
  await page.goto('/')
  await expect(page.locator('tbody tr').first()).toBeVisible()
})

test('a personal view restores scope, sort, search, filters and table settings, and supports explicit updates', async ({
  page,
}) => {
  await page.locator('.issue-scopes button').filter({ hasText: '我关注的' }).click()
  await search(page).fill('SIB-')
  await filter(page, '优先级', 'P1')
  await page.locator('th.col-id button').click()
  await button(page, '列表设置').click()
  await option(page, '所属模块').click()
  await option(page, '紧凑模式').click()
  await page.keyboard.press('Escape')
  await button(page, '每页条数').click()
  await option(page, '20 条').click()
  const ids = await page.locator('tbody .col-id').allTextContents()
  expect(ids.length).toBeGreaterThan(0)
  await save(page, '  关注清单  ')
  await page.reload()
  await page.locator('.issue-scopes button').filter({ hasText: '我负责的' }).click()
  await page.locator('tbody input').first().check()
  await apply(page, '关注清单')
  await expect(page.locator('h1')).toHaveText('我关注的')
  await expect(page.locator('.bulk')).toBeHidden()
  await expect(search(page)).toHaveValue('SIB-')
  await expect(page.locator('.applied')).toContainText('P1')
  await expect(page.locator('tbody .col-id')).toHaveText(ids)
  await expect(page.locator('th.col-id')).toHaveAttribute('aria-sort', 'ascending')
  await expect(page.locator('.col-module')).toHaveCount(0)
  await expect(page.locator('.list-frame')).toHaveClass(/dense/)
  await expect(button(page, '每页条数')).toContainText('20')
  await button(page, '看板').click()
  await expect(views(page)).toHaveAttribute('title', '关注清单（未保存）')
  await apply(page, '更新当前视图')
  await apply(page, '默认视图')
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 客户端')
  await expect(search(page)).toHaveValue('')
  await apply(page, '关注清单')
  await expect(page.locator('.board')).toBeVisible()
  await button(page, '列表').click()
  await expect(page.locator('.col-module')).toHaveCount(0)
})

test('rename, conflict validation, deletion and project/member isolation', async ({ page }) => {
  await page.locator('.issue-scopes button').filter({ hasText: '我负责的' }).click()
  await save(page, '分诊')
  await apply(page, '保存为新视图')
  await page.getByLabel('视图名称').fill(' 分诊 ')
  await button(page, '保存').click()
  await expect(page.getByRole('alert')).toContainText('已存在')
  await button(page, '取消').click()
  await apply(page, '重命名 分诊')
  await page.getByLabel('视图名称').fill('待跟进')
  await page.getByLabel('视图名称').press('Enter')
  await expect(views(page)).toHaveAttribute('title', '待跟进')
  for (const account of ['chen', 'wuli']) {
    await login(page, account)
    await page.reload()
    await views(page).click()
    await expect(page.locator('.view-item')).toHaveCount(account === 'chen' ? 0 : 1)
    await page.keyboard.press('Escape')
  }
  for (const name of ['数据中心', '客户端']) {
    await button(page, '切换项目').click()
    await option(page, name).click()
    await views(page).click()
    await expect(page.locator('.view-item')).toHaveCount(name === '数据中心' ? 0 : 1)
    await page.keyboard.press('Escape')
  }
  await apply(page, '待跟进')
  await expect(page.locator('h1')).toHaveText('我负责的')
  await apply(page, '删除 待跟进')
  await button(page, '取消').click()
  await apply(page, '删除 待跟进')
  await button(page, '删除').click()
  await expect(page.locator('h1')).toHaveText('我负责的')
  await page.reload()
  await views(page).click()
  await expect(page.locator('.view-item')).toHaveCount(0)
})

test('mobile view controls retain a tag source and never overflow with long names or active filters', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: '标签筛选' }).click()
  await page.getByRole('button', { name: '线上问题', exact: true }).click()
  await button(page, '看板').click()
  await button(page, '看板设置').click()
  await page.getByLabel('排序字段').selectOption('priority')
  await page.keyboard.press('Escape')
  await search(page).fill('SIB-')
  const name = '待处理的线上缺陷'.repeat(4)
  await save(page, name)
  await button(page, '清空筛选').click()
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 客户端')
  await apply(page, name)
  await expect(page.locator('h1')).toHaveText('线上问题')
  await expect(page.locator('.applied')).toContainText('线上问题')
  await expect(search(page)).toHaveValue('SIB-')
  await button(page, '看板设置').click()
  await expect(page.getByLabel('排序字段')).toHaveValue('priority')
  await page.keyboard.press('Escape')
  await filter(page, '状态', '处理中')
  await filter(page, '负责人', '陈良')
  await filter(page, '优先级', 'P1')
  await page.evaluate(() => document.fonts.ready)
  for (const width of [320, 375, 430, 700, 768, 810, 921, 960, 1024, 1171, 1280, 1440]) {
    await page.setViewportSize({ width, height: 812 })
    await expect(views(page)).toBeVisible()
    await expect(button(page, '看板设置')).toBeVisible()
    const overflow = await page
      .locator('main, .toolbar, .filters, .toolbar button')
      .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className))
    expect(overflow, String(width)).toEqual([])
  }
})

async function ticket(page: Page) {
  const id = await createIssue(page, '视图分诊测试', { priority: 2 }, 2)
  await button(page, '切换项目').click()
  await option(page, '数据中心').click()
  await search(page).fill('SIB-' + id)
  await expect(page.locator('tbody tr')).toHaveCount(1)
  return id
}

test('bulk selection follows current revisions and drops rows that leave the filter', async ({ page }) => {
  const id = await ticket(page)
  await page.locator('tbody input').check()
  await page.request.post(api + 'changes', {
    data: { project: 2, kind: 'edit', targets: [{ id, rev: 1 }], fields: { title: '最新标题' } },
  })
  await expect(page.locator('tbody')).toContainText('最新标题')
  await button(page, '批量修改优先级').click()
  await option(page, 'P1').click()
  await expect(page.locator('tbody')).toContainText('P1')
  await filter(page, '优先级', 'P1')
  await page.locator('tbody input').check()
  await page.locator('tbody .col-priority button').click()
  await option(page, 'P2').click()
  await expect(page.locator('tbody tr')).toHaveCount(0)
  await expect(page.locator('.bulk')).toHaveCount(0)
  await page.locator('.applied button').first().click()
  await expect(page.locator('tbody input')).not.toBeChecked()
})

test('a conflict during a bulk edit rolls back the batch and requires a fresh selection', async ({ page }) => {
  const first = await createIssue(page, '并发分诊甲')
  await createIssue(page, '并发分诊乙')
  await search(page).fill('并发分诊')
  await expect(page.locator('tbody tr')).toHaveCount(2)
  const all = page.getByLabel('选择本页')
  await all.check()
  const pending = Promise.withResolvers<void>()
  await page.route('**/api/changes', async (route) => {
    await pending.promise
    await route.continue()
  }, { times: 1 })
  await button(page, '批量修改优先级').click()
  await option(page, 'P1').click()
  try {
    await expect(page.locator('.bulk')).toContainText('正在更新 2 条')
    await expect(all).toBeDisabled()
    const other = await page.request.post(api + 'changes', {
      data: { project: 1, kind: 'edit', targets: [{ id: first, rev: 1 }], fields: { priority: 0 } },
    })
    expect(other.ok()).toBeTruthy()
  } finally {
    pending.resolve()
  }
  await expect(page.locator('.toast')).toContainText('重新勾选')
  await expect(page.locator('.bulk')).toBeHidden()
  await expect(page.locator('tbody input:checked')).toHaveCount(0)
  await expect(page.locator('tbody .col-priority')).toHaveText(['P0', 'P2'])
  await all.check()
  await button(page, '批量修改优先级').click()
  await option(page, 'P0').click()
  await expect(page.locator('.toast')).toHaveText('已更新 1 条缺陷')
  await expect(page.locator('tbody .col-priority')).toHaveText(['P0', 'P0'])
})

test('full issue keys match exactly and CSV exports only selected rows with their context', async ({ page }) => {
  const id = await createIssue(page, '导出核对甲', {
    tags: [0, 3], environment: 2, description: '含有"引号",换行\n第二行',
  })
  await createIssue(page, '导出核对乙，关联 SIB-' + id + '0')
  await search(page).fill('sib-' + id)
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody')).toContainText('导出核对甲')
  await search(page).fill('#' + id)
  await filter(page, '优先级', 'P0')
  await expect(page.locator('.empty')).toContainText('暂无符合条件的缺陷')
  await button(page, '清空筛选').click()
  await search(page).fill('导出核对')
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await page.getByRole('checkbox', { name: '选择 SIB-' + id, exact: true }).check()
  const saving = page.waitForEvent('download')
  await button(page, '导出所选').click()
  const csv = await readFile(await (await saving).path(), 'utf8')
  expect(csv).toContain('导出核对甲')
  expect(csv).not.toContain('导出核对乙')
  expect(csv).toContain('"含有""引号"",换行\n第二行","预发布环境","线上问题、移动端"')
})

test('a successful board move releases only the blocking state filter, not the saved view', async ({
  page,
}) => {
  const id = await ticket(page)
  await filter(page, '优先级', 'P2')
  await filter(page, '状态', '待处理')
  await button(page, '看板').click()
  await save(page, '待处理分诊')
  const card = page.locator('.board button')
  const lanes = page.locator('.board section')
  await card.dragTo(lanes.nth(3))
  await expect(page.locator('.toast')).toContainText('无法移至')
  await expect(page.locator('.applied')).toContainText('待处理')
  // Keep interception active while the 409 triggers its immediate sync request.
  await page.route(api + 'changes', (route) =>
    route.fulfill({ status: 409, json: { message: '缺陷已被更新' } }),
  )
  const refreshed = page.waitForResponse('**/team/api/sync?*')
  await card.dragTo(lanes.nth(1))
  await expect(page.locator('.toast')).toContainText('缺陷已被更新')
  expect((await refreshed).ok()).toBeTruthy()
  await page.unroute(api + 'changes')
  await expect(page.locator('.applied')).toContainText('待处理')
  await expect(views(page)).toHaveAttribute('title', '待处理分诊')
  await card.dragTo(lanes.nth(1))
  await expect(lanes.nth(1)).toContainText('SIB-' + id)
  await expect(page.locator('.applied')).not.toContainText('待处理')
  await expect(page.locator('.applied')).toContainText('P2')
  await expect(search(page)).toHaveValue('SIB-' + id)
  await apply(page, '待处理分诊')
  await expect(page.locator('.applied')).toContainText('待处理')
  await expect(card).toHaveCount(0)
})

test('a late drop response does not reset newer filters', async ({ page }) => {
  await ticket(page)
  await filter(page, '状态', '待处理')
  await button(page, '看板').click()
  const pending = Promise.withResolvers<void>()
  await page.route(
    '**/api/changes',
    async (route) => {
      await pending.promise
      await route.continue()
    },
    { times: 1 },
  )
  const request = page.waitForRequest('**/api/changes')
  await page.locator('.board button').dragTo(page.locator('.board section').nth(1))
  await request
  await filter(page, '状态', '已关闭')
  pending.resolve()
  await expect(page.locator('.toast')).toHaveText('已移至处理中')
  await expect(page.locator('.applied')).toContainText('已关闭')
})
