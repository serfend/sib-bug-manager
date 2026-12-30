import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

async function start(page: Page, actor = 1) {
  const data: Workspace = {
    actor, projects: [{ id: 1, name: '集成测试' }], seen: {}, issues: [],
    members: [
      { id: 1, name: '吴丽', role: '项目管理员' },
      { id: 2, name: '林城', role: '开发工程师', projects: [1] },
      { id: 3, name: '观察同事', role: '观察员', projects: [1] },
      { id: 4, name: '其他项目', role: '产品经理', projects: [2] },
    ],
  }
  const writes: object[] = []
  await page.route('**/team/api/**', (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === 'POST') writes.push({ path, ...req.postDataJSON() })
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'owners', ...data } })
    if (path.endsWith('/mail/availability')) return route.fulfill({ json: { available: actor === 2 } })
    if (path.endsWith('/admin/invites') && req.method() === 'POST') {
      return route.fulfill({ json: { id: 12, code: 'mock-only', expires: Date.now() + 86400000 } })
    }
    return route.abort()
  })
  await page.goto('/')
  await page.getByRole('button', { name: '新建缺陷', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '新建缺陷' })
  const owner = editor.getByRole('button', { name: '负责人', exact: true })
  const menu = page.getByRole('dialog', { name: '负责人', exact: true })
  return { owner, menu, editor, data, writes }
}

test('new issues can search a small owner list by name or role', async ({ page }) => {
  const { owner, menu } = await start(page)
  await owner.click()
  const search = menu.getByRole('searchbox', { name: '搜索负责人' })
  const names = menu.locator('.person .truncate')
  await expect(search).toBeFocused()
  await search.fill('林')
  await expect(names).toHaveText(['林城'])
  await search.fill('观察')
  await expect(menu).toContainText('没有匹配的项目成员')
  await search.clear()
  await expect(names).toHaveText(['未分配', '吴丽', '林城'])
  await search.fill('开发')
  await expect(names).toHaveText(['林城'])
  await search.press('ArrowDown')
  await page.keyboard.press('Enter')
  await menu.getByRole('button', { name: '确定' }).click()
  await expect(owner).toContainText('林城')
  await owner.click()
  await expect(search).toHaveValue('')
})

test('a long owner list keeps the next choice steady and selected people accessible', async ({ page }, info) => {
  const { owner, menu, editor, data } = await start(page)
  await editor.getByLabel('缺陷标题').fill('订单详情页切换标签后金额未刷新')
  await editor.getByLabel('缺陷描述').fill('订单金额变更后，在订单详情与支付记录间切换，页面仍显示旧金额。')
  data.members.push(
    { id: 5, name: '陈知夏', role: '测试工程师', projects: [1] },
    { id: 6, name: '许然', role: '产品经理', projects: [1] },
    { id: 7, name: '夏宁', role: '开发工程师', projects: [1] },
    { id: 8, name: '赵明远', role: '测试工程师', projects: [1] },
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await owner.click()
  const row = (name: string) => menu.locator('.menu-item').filter({ hasText: name })
  await expect(row('赵明远')).toBeAttached()
  await expect(menu.getByRole('status')).toContainText('邮件提醒未启用')
  await row('吴丽').hover()
  const position = (await row('林城').boundingBox())!
  await row('吴丽').click()
  expect((await row('林城').boundingBox())!.y).toBeCloseTo(position.y, 0)
  await row('林城').click()
  await row('陈知夏').click()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('roster.png'), animations: 'disabled' })
  for (const name of ['许然', '夏宁', '赵明远']) await row(name).click()
  await expect(menu.getByRole('button', { name: '移除负责人 赵明远' })).toBeInViewport()
  await expect(menu).toContainText('已选 6 人')
  await menu.getByRole('button', { name: '确定' }).click()
  await expect(owner.locator('.person')).toHaveCount(6)
  expect(await owner.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
})

test('an owner invitation is scoped to this project and requires acceptance before selection', async ({ page }) => {
  const { owner, menu, editor, data, writes } = await start(page)
  const title = editor.getByLabel('缺陷标题')
  await title.fill('保留已输入内容')
  await owner.click()
  await expect(menu.getByRole('status')).toContainText('邮件提醒未启用')
  await expect(menu.locator('.person .truncate')).toHaveText(['未分配', '吴丽', '林城'])
  await menu.getByRole('button', { name: '新增负责人' }).click()
  const invite = page.getByRole('dialog', { name: '新增负责人' })
  await expect(invite).toContainText('集成测试')
  await expect(invite.getByRole('group', { name: '分享范围' })).toHaveCount(0)
  await expect(invite.locator('option')).toHaveText(['开发工程师 · 协作', '测试工程师 · 验收', '产品经理 · 协作'])
  await invite.getByLabel('姓名', { exact: true }).fill('小宇')
  await invite.getByLabel('登录账号').fill('guest@example.test')
  await invite.getByRole('button', { name: '生成邀请' }).click()
  await expect(invite.getByLabel('邀请链接')).toHaveValue(/#invite=mock-only$/)
  await expect(invite).toContainText('未发送邮件')
  await invite.getByRole('button', { name: '完成' }).click()
  await expect(title).toHaveValue('保留已输入内容')
  await expect(owner).toContainText('未分配')
  await owner.click()
  await expect(menu).not.toContainText('小宇')
  data.members.push({ id: 5, name: '小宇', role: '开发工程师', projects: [1] })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await menu.locator('.menu-item').filter({ hasText: '小宇' }).click()
  await menu.getByRole('button', { name: '确定' }).click()
  await expect(owner).toContainText('小宇')
  expect(writes).toEqual([{
    path: '/team/api/admin/invites', actor: 1, role: '开发工程师',
    project: 1, name: '小宇', login: 'guest@example.test',
  }])
})

test('collaborators can assign without seeing invitations or assuming mail delivery', async ({ page }) => {
  const { owner, menu, writes } = await start(page, 2)
  await owner.click()
  await expect(menu.getByRole('status')).toContainText('已验证邮箱并订阅指派提醒')
  await expect(menu.getByRole('button', { name: '新增负责人' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.route('**/team/api/mail/availability', (route) => route.abort())
  await owner.click()
  await expect(menu.getByRole('status')).toContainText('无法确认邮件提醒状态')
  await menu.locator('.menu-item').filter({ hasText: '吴丽' }).click()
  await menu.getByRole('button', { name: '确定' }).click()
  await expect(owner).toContainText('吴丽')
  expect(writes).toEqual([])
})
