import { expect, test, type Page } from '@playwright/test'
import { api, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const checkbox = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true })

async function open(page: Page, project: number) {
  await page.goto('/team#project=' + project)
  await button(page, '成员与设置').click()
  await button(page, '项目成员').click()
  await button(page, '邀请成员').click()
}

test('select existing users across searches, keep both invitation drafts and grant only this project', async ({ page, browser }) => {
  const actor = await login(page)
  const result = await page.request.post(api + 'changes', { data: { kind: 'project', name: '成员邀请验证' } })
  const { result: project } = await result.json()
  const peer = await browser.newPage()
  try {
    async function register(name: string, login: string, role: string) {
      const invite = await page.request.post(api + 'admin/invites', { data: { role, project: 2 } })
      const join = await peer.request.post(api + 'auth/register', {
        data: { code: (await invite.json()).code, name, login, password },
      })
      expect(join.ok()).toBeTruthy()
      return (await join.json()).member
    }
    const dev = await register('赵晓晨', 'invite-zhao@example.com', '开发工程师')
    const reader = await register('高晓月', 'invite-gao', '观察员')
    await open(page, project)
    const dialog = page.getByRole('dialog', { name: '邀请成员' })
    await expect(button(page, '添加到项目')).toBeDisabled()
    await expect(checkbox(page, '吴丽，已加入')).toBeDisabled()
    const search = dialog.getByRole('searchbox', { name: '搜索用户' })
    await search.fill('INVITE-ZHAO')
    await checkbox(page, '赵晓晨').check()
    await search.fill('晓月')
    await checkbox(page, '高晓月').check()
    await button(page, '链接邀请').click()
    await dialog.getByLabel('姓名', { exact: true }).fill('预设用户')
    await button(page, '从用户管理选择').click()
    await expect(checkbox(page, '高晓月')).toBeChecked()
    await button(page, '移除 赵晓晨').click()
    await search.fill('#' + dev)
    await checkbox(page, '赵晓晨').check()
    await button(page, '链接邀请').click()
    await expect(dialog.getByLabel('姓名', { exact: true })).toHaveValue('预设用户')
    await button(page, '从用户管理选择').click()
    await page.setViewportSize({ width: 320, height: 690 })
    await search.clear()
    await dialog.getByLabel('筛选用户角色').selectOption('观察员')
    await expect(checkbox(page, '赵晓晨')).toHaveCount(0)
    await expect(checkbox(page, '高晓月')).toBeChecked()
    expect(await dialog.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    const sent = page.waitForRequest(api + 'admin/project-members')
    await button(page, '添加到项目 (2)').click()
    expect((await sent).postDataJSON()).toEqual({ actor, project, ids: [reader, dev] })
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.access-row').filter({ hasText: '高晓月' })).toContainText('观察员')
    await expect(page.locator('.access-row').filter({ hasText: '赵晓晨' })).toContainText('开发工程师')
    const { projects } = await (await peer.request.get(api + 'sync')).json()
    expect(projects.map((p: { id: number }) => p.id)).toEqual([2, project])
  } finally {
    await peer.close()
  }
})

test('only directory matches can be selected; errors, concurrent changes and repeated clicks are safe', async ({ page }) => {
  await login(page)
  const members = [
    { id: 1, name: '管理员', role: '项目管理员' },
    { id: 2, name: '可添加用户', role: '观察员' },
    { id: 3, name: '停用用户', role: '产品经理' },
    { id: 4, name: '不可见用户', role: '测试工程师' },
    { id: 5, name: '工作区用户', role: '开发工程师', workspace: true },
  ]
  await page.route('**/team/api/auth/status', (route) => route.fulfill({ json: { member: 1 } }))
  await page.route('**/team/api/events', (route) => route.fulfill({ status: 204 }))
  await page.route('**/team/api/sync**', (route) => route.fulfill({ json: {
    type: 'reset', cursor: 'directory', actor: 1, members, projects: [{ id: 1, name: '测试' }], issues: [], seen: {},
  } }))
  let loads = 0
  let writes = 0
  await page.route('**/team/api/admin/users', (route) => ++loads === 1 ? route.fulfill({ status: 503, json: {} }) :
    route.fulfill({ json: members.filter((m) => m.id !== 4).map(({ id }) =>
      ({ id, login: 'login' + id, disabled: id === 3 || (id === 2 && writes > 0) })) }))
  const release = Promise.withResolvers<void>()
  await page.route('**/team/api/admin/project-members', async (route) => {
    writes++
    await release.promise
    await route.fulfill({ status: 409, json: { code: 'PROJECT_MEMBERS_CHANGED', message: '名单已变更' } })
  })
  try {
    await open(page, 1)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('alert')).toContainText('加载失败')
    await button(page, '重新加载').click()
    await expect(checkbox(page, '停用用户，已停用')).toBeDisabled()
    await expect(checkbox(page, '工作区用户，已加入')).toBeDisabled()
    await expect(dialog).not.toContainText('不可见用户')
    await checkbox(page, '可添加用户').check()
    await button(page, '添加到项目 (1)').dblclick()
    await page.keyboard.press('Escape')
    await expect(button(page, '链接邀请')).toBeDisabled()
    release.resolve()
    await expect(dialog.getByRole('alert')).toContainText('名单已变更')
    await expect(checkbox(page, '可添加用户，已停用')).toBeDisabled()
    await expect(button(page, '添加到项目')).toBeDisabled()
    expect(writes).toBe(1)
  } finally {
    release.resolve()
  }
})
