import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test.beforeEach(async ({ page }) => {
  const workspace: Workspace = {
    actor: 7,
    members: [{ id: 7, name: '吴丽', role: '项目管理员' }],
    projects: [
      { id: 1, name: '客户端' },
      { id: 2, name: '数据中心' },
    ],
    issues: [],
    seen: {},
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: workspace.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync'))
      return route.fulfill({ json: { type: 'reset', cursor: 'invites', ...workspace } })
    return route.abort()
  })
  await page.goto('/')
  await button(page, '成员与设置').click()
  await button(page, '项目成员').click()
})

async function expectLocked(page: Page, action: string) {
  const dialog = page.getByRole('dialog', { name: '邀请成员' })
  await expect(button(page, action)).toBeDisabled()
  await expect(button(page, '撤销邀请').first()).toBeDisabled()
  await expect(button(page, '撤销邀请').last()).toBeDisabled()
  await page.keyboard.press('Escape')
  await button(page, '关闭').click()
  await page.locator('.backdrop').click({ position: { x: 4, y: 4 } })
  await expect(dialog).toBeVisible()
}

test('a delayed list precedes creation and the new invite is independently revocable', async ({ page }) => {
  const load = Promise.withResolvers<void>()
  const create = Promise.withResolvers<void>()
  const revoke = Promise.withResolvers<void>()
  const expires = Date.now() + 86_400_000
  const posts: object[] = []
  const revoked: number[] = []
  await page.route('**/team/api/admin/invites', async (route) => {
    if (route.request().method() === 'GET') {
      await load.promise
      return route.fulfill({
        json: [
          { id: 18, project: 2, role: '产品经理', expires },
          { id: 17, project: 1, role: '开发工程师', expires: expires - 60_000 },
        ],
      })
    }
    posts.push(route.request().postDataJSON())
    await create.promise
    return route.fulfill({ json: { id: 19, code: 'new-code', expires } })
  })
  await page.route('**/team/api/admin/revoke', async (route) => {
    revoked.push(route.request().postDataJSON().id)
    await revoke.promise
    return route.fulfill({ json: { ok: true } })
  })
  const generate = button(page, '生成邀请')
  const role = page.getByLabel('成员角色')
  const rows = page.locator('.invite-row')
  const link = page.getByLabel('邀请链接')
  try {
    await button(page, '邀请成员').click()
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('正在加载')
    await expect(generate).toBeDisabled()
    expect(posts).toEqual([])
    load.resolve()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('开发工程师')
    await role.selectOption('测试工程师')
    await generate.dblclick()
    await expect(generate).toBeDisabled()
    await expect(role).toBeDisabled()
    await expectLocked(page, '取消')
    await expect.poll(() => posts).toEqual([{ actor: 7, project: 1, role: '测试工程师' }])
    create.resolve()
    await expect(link).toHaveValue(new URL('/team#invite=new-code', page.url()).href)
    await expect(page.getByRole('heading', { name: '待接受 · 2' })).toBeVisible()
    const date = await page.evaluate((ms) => new Date(ms).toLocaleString('zh-CN', { hour12: false }), expires)
    await expect(rows.first()).toHaveText('测试工程师' + date + ' 到期')
    await expect(rows.last()).toContainText('开发工程师')
    await rows.first().getByRole('button', { name: '撤销邀请' }).dblclick()
    await expectLocked(page, '完成')
    await expect.poll(() => revoked).toEqual([19])
    revoke.resolve()
    await expect(link).toHaveCount(0)
    await expect(generate).toBeEnabled()
    await expect(role).toHaveValue('测试工程师')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('开发工程师')
    await expect(button(page, '撤销邀请')).toBeEnabled()
    expect(posts).toHaveLength(1)
    expect(revoked).toEqual([19])
  } finally {
    load.resolve()
    create.resolve()
    revoke.resolve()
  }
})

test('failed loads and writes can be retried without losing other invitations or the link', async ({ page }) => {
  const expires = Date.now() + 86_400_000
  let loads = 0
  let creates = 0
  const revoked: number[] = []
  await page.route('**/team/api/admin/invites', (route) => {
    if (route.request().method() === 'GET') {
      if (++loads === 1) return route.fulfill({ status: 503, json: { message: '列表暂不可用' } })
      return route.fulfill({
        json: [
          { id: 22, project: 1, role: '产品经理', expires },
          { id: 21, project: 1, role: '开发工程师', expires },
        ],
      })
    }
    if (++creates === 1) return route.fulfill({ status: 503, json: { message: '生成失败' } })
    // The original 22 was accepted elsewhere. The new 22 must not replace 21 with the same role.
    return route.fulfill({ json: { id: 22, code: 'retry-code', expires } })
  })
  await page.route('**/team/api/admin/revoke', (route) => {
    revoked.push(route.request().postDataJSON().id)
    if (revoked.length === 1) return route.fulfill({ status: 503, json: { message: '撤销失败' } })
    return route.fulfill({ json: { ok: true } })
  })
  const generate = button(page, '生成邀请')
  const rows = page.locator('.invite-row')
  const link = page.getByLabel('邀请链接')
  await button(page, '邀请成员').click()
  await expect(page.getByRole('alert')).toContainText('列表暂不可用')
  await expect(generate).toBeDisabled()
  await button(page, '重新加载').click()
  await expect(rows).toContainText(['产品经理', '开发工程师'])
  await generate.click()
  await expect(page.locator('.toast')).toHaveText('生成失败')
  await expect(rows).toContainText(['产品经理', '开发工程师'])
  await expect(link).toHaveCount(0)
  await generate.click()
  await expect(link).toHaveValue(/#invite=retry-code$/)
  await expect(rows).toHaveCount(2)
  await expect(rows).toContainText(['开发工程师', '开发工程师'])
  const revoke = button(page, '撤销邀请')
  await revoke.first().click()
  await expect(page.locator('.toast')).toHaveText('撤销失败')
  await expect(rows).toHaveCount(2)
  await expect(link).toHaveValue(/#invite=retry-code$/)
  await revoke.last().click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('开发工程师')
  await expect(link).toHaveValue(/#invite=retry-code$/)
  await revoke.click()
  await expect(link).toHaveCount(0)
  await expect(rows).toHaveCount(0)
  await expect(generate).toBeEnabled()
  expect(revoked).toEqual([22, 21, 22])
  expect(loads).toBe(2)
  expect(creates).toBe(2)
  await button(page, '取消').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
