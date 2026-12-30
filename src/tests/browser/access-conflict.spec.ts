import { expect, test, type Page } from '@playwright/test'

async function openAccess(page: Page, conflict?: Promise<void>) {
  const admin = { id: 11, name: '管理员', role: '项目管理员', projects: [] }
  const member = { id: 12, name: '方杰', role: '开发工程师', projects: [1, 2] }
  const projects = ['前端', '接口', '工具'].map((name, i) => ({ id: i + 1, name }))
  const posts: object[] = []
  await page.addInitScript(() => {
    Object.defineProperty(window, 'EventSource', { value: undefined })
  })
  await page.route('**/team/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
    const reply = (json: object, status = 200) => route.fulfill({ status, headers, json })
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (url.pathname.endsWith('/auth/status')) return reply({ initialized: true, member: admin.id })
    if (url.pathname.endsWith('/sync')) {
      const cursor = 'directory'
      if (url.searchParams.has('cursor')) {
        // In the 409 case the regular sync stream hasn't seen the competing write yet.
        return reply({ type: 'delta', cursor, ...(!conflict && { members: [admin, member] }) })
      }
      return reply({
        type: 'reset', cursor, actor: admin.id, members: [admin, member], projects, issues: [], seen: {},
      })
    }
    if (url.pathname.endsWith('/admin/member')) {
      posts.push(request.postDataJSON())
      if (conflict && posts.length === 1) {
        await conflict
        return reply({ message: '成员权限已变更，请重新载入最新权限', code: 'MEMBER_ACCESS_CHANGED' }, 409)
      }
      return reply({ ok: true })
    }
    return route.abort()
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await button('成员与设置').click()
  await button('项目成员').click()
  await button('工作区账号与权限').click()
  await button('管理 方杰 的权限').click()
  const dialog = page.getByRole('dialog', { name: '成员权限 · 方杰' })
  return {
    admin, member, posts, button, dialog,
    role: dialog.getByLabel('工作空间角色'),
    project: (name: string) => dialog.getByRole('checkbox', { name }),
    save: button('保存权限'),
    reload: button('重新载入最新权限'),
  }
}

test('a directory update blocks a stale member draft until the administrator reloads it', async ({ page }) => {
  const { admin, member, posts, dialog, role, project, save, reload } = await openAccess(page)
  await expect(save).toBeDisabled()
  await project('前端').uncheck()
  await expect(save).toBeEnabled()
  await project('前端').check()
  await expect(save).toBeDisabled()
  await role.selectOption('产品经理')

  const sync = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  admin.name = '周燕'
  member.projects = [2, 1]
  await sync()
  await expect(page.locator('.access-row').filter({ hasText: '周燕' })).toBeVisible()
  await expect(save).toBeEnabled()
  await expect(reload).toHaveCount(0)

  // The other window swaps one project for another without changing the count or role.
  member.projects = [2, 3]
  await sync()
  await expect(dialog.getByRole('alert')).toContainText('成员权限已变更')
  await expect(save).toBeDisabled()
  await expect(role).toHaveValue('产品经理')
  await expect(project('前端')).toBeChecked()
  await expect(project('工具')).not.toBeChecked()
  expect(posts).toHaveLength(0)

  await reload.click()
  await expect(role).toHaveValue('开发工程师')
  await expect(project('前端')).not.toBeChecked()
  await expect(project('工具')).toBeChecked()
  await expect(save).toBeDisabled()
  await role.selectOption('产品经理')
  await save.click()
  await expect(dialog).toBeHidden()
  expect(posts).toEqual([{
    actor: 11, id: 12, role: '产品经理', projects: [2, 3],
    base: { role: '开发工程师', projects: [2, 3] },
  }])
})

test('an open issue blocks revocation without discarding the editable permission draft', async ({ page }) => {
  const { dialog, project, role, save, reload } = await openAccess(page)
  await page.route('**/team/api/admin/member', (route) =>
    route.fulfill({ status: 409, json: { message: '请先转交该成员在移除项目中的未关闭缺陷' } }),
  )
  await role.selectOption('产品经理')
  await project('前端').uncheck()
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('请先转交')
  await expect(reload).toHaveCount(0)
  await expect(project('前端')).not.toBeChecked()
  await expect(project('前端')).toBeEnabled()
  await expect(role).toHaveValue('产品经理')
  await expect(save).toBeEnabled()
})

test('a pending member save cannot repeat or dismiss; 409 reloads before directory sync', async ({ page }) => {
  const gate = Promise.withResolvers<void>()
  const { member, posts, button, dialog, role, project, save, reload } = await openAccess(page, gate.promise)
  await project('工具').check()
  try {
    await save.dblclick()
    await expect.poll(() => posts.length).toBe(1)
    await expect(save).toBeDisabled()
    await expect(role).toBeDisabled()
    await expect(project('接口')).toBeDisabled()
    await expect(button('取消')).toBeDisabled()
    const guarded = await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
    expect(guarded).toBe(true)
    await button('关闭').click()
    await page.keyboard.press('Escape')
    await page.locator('.backdrop').click({ position: { x: 4, y: 4 } })
    await expect(dialog).toBeVisible()
    member.role = '测试工程师'
  } finally {
    gate.resolve()
  }
  await expect(dialog.getByRole('alert')).toContainText('成员权限已变更')
  await expect(project('工具')).toBeChecked()
  await expect(save).toBeDisabled()
  expect(posts).toEqual([{
    actor: 11, id: 12, role: '开发工程师', projects: [1, 2, 3],
    base: { role: '开发工程师', projects: [1, 2] },
  }])
  await reload.click()
  await expect(role).toHaveValue('测试工程师')
  await expect(project('工具')).not.toBeChecked()
  await expect(save).toBeDisabled()
  await project('工具').check()
  await save.click()
  await expect(dialog).toBeHidden()
  expect(posts).toHaveLength(2)
  expect(posts[1]).toMatchObject({
    role: '测试工程师', projects: [1, 2, 3], base: { role: '测试工程师', projects: [1, 2] },
  })
})
