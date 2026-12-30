import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { startService } from '../../api/service.mjs'
import { defaultMenus, menuGroups } from '../../shared/menu-catalog.mjs'
import { webFrontend } from '../../web/host.mjs'
import { password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('favorites follow the account, stay ordered and open only authorized live menu entries', async ({ page, browser }) => {
  const frontend = webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null })
  const service = await startService({ port: 0, filename: ':memory:', frontend })
  const url = service.url + '/team'
  const second = await browser.newPage()
  const peer = await browser.newPage()
  const post = async (client: Page, path: string, data: object) => {
    const response = await client.request.post(url + '/api/' + path, { data })
    expect(response.ok()).toBeTruthy()
    return response.json()
  }
  const click = (name: string) => button(page, name).click()
  try {
    const { member } = await post(page, 'auth/register', { login: 'owner', name: '林青', password, project: '客户端' })
    const { code } = await post(page, 'admin/invites', { project: 1, role: '观察员' })
    await post(peer, 'auth/register', { login: 'viewer', name: '赵迪', code, password })
    await post(second, 'auth/login', { login: 'owner', password })
    const stored = async () => (await (await page.request.get(url + '/api/shared-views?project=0',
      { headers: { 'X-Sib-Actor': String(member) } })).json()).home.favorites ?? []
    await page.goto(url)
    const groupCount = defaultMenus.filter(item => Object.hasOwn(menuGroups, item.key)).length
    await expect(page.locator('.nav-parent[aria-expanded=false]')).toHaveCount(groupCount)
    await expect(button(page, '收藏')).toHaveCount(0)
    await click('系统管理')
    await click('收藏系统日志')
    await click('收藏成员与设置')
    await click('测试验证')
    await button(page, '收藏测试计划').press('Enter')
    await expect(page.locator('h1')).toHaveText('缺陷管理 · 客户端')
    await expect(button(page, '成员与设置')).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(stored).toEqual(['系统日志', '项目管理', '测试计划'])
    await page.reload()
    await expect(page.locator('.nav-parent[aria-expanded=false]')).toHaveCount(groupCount + 1)
    await click('收藏')
    await expect(page.getByRole('button', { name: /^打开收藏 / })).toHaveText(['系统日志', '成员与设置', '测试计划'])
    await click('打开收藏 成员与设置')
    await expect(button(page, '成员与设置')).toBeFocused()
    await expect(button(page, '项目设置')).toBeVisible()
    await click('打开收藏 测试计划')
    await expect(button(page, '打开收藏 测试计划')).toHaveAttribute('aria-current', 'page')
    await expect(button(page, '测试验证')).toHaveAttribute('aria-expanded', 'false')
    await second.goto(url)
    await button(second, '收藏').click()
    await button(second, '从收藏移除系统日志').press('Enter')
    await expect(button(second, '打开收藏 成员与设置')).toBeFocused()
    await expect.poll(stored).toEqual(['项目管理', '测试计划'])
    // The first session is now one revision behind. Its addition must not undo the removal.
    await click('收藏项目概览')
    await expect.poll(stored).toEqual(['项目管理', '测试计划', '项目概览'])
    await expect(button(page, '打开收藏 系统日志')).toHaveCount(0)
    await button(second, '我的工作台').click()
    await button(second, '将我的工作台设为首页').click()
    await expect(button(second, '恢复缺陷管理首页')).toBeEnabled()
    await expect(button(second, '打开收藏 项目概览')).toBeVisible()
    await peer.goto(url)
    await button(peer, '业务管理').click()
    await expect(button(peer, '收藏')).toHaveCount(0)
    await expect(button(peer, '收藏用户管理')).toHaveCount(0)
    await expect(button(peer, '收藏权限管理')).toHaveCount(0)
    await expect(button(peer, '系统管理')).toHaveCount(0)
    await click('业务管理')
    await click('收藏权限管理')
    await expect.poll(stored).toContain('权限管理')
    await click('打开收藏 权限管理')
    await expect(button(page, '权限管理')).toHaveAttribute('aria-current', 'page')
    await click('从收藏移除权限管理')
    await expect.poll(stored).not.toContain('权限管理')
    await page.setViewportSize({ width: 360, height: 720 })
    await click('展开导航')
    await click('打开收藏 项目概览')
    await expect(page.locator('aside')).toBeHidden()
    await expect(page.locator('.crumbs')).toContainText('项目概览')
    await click('展开导航')
    for (const name of ['测试计划', '成员与设置', '项目概览']) await click('从收藏移除' + name)
    await expect(button(page, '收藏')).toHaveCount(0)
    await expect(button(page, '我的工作台')).toBeFocused()
    await expect.poll(stored).toEqual([])
    await expect(button(page, '恢复缺陷管理首页')).toBeEnabled()
    await page.route('**/api/shared-views', route => route.abort(), { times: 1 })
    await click('收藏项目概览')
    await expect(page.locator('.toast')).toContainText('收藏未能保存')
    await expect(button(page, '收藏项目概览')).toHaveAttribute('aria-pressed', 'false')
    await expect(button(page, '收藏')).toHaveCount(0)
  } finally {
    await second.close()
    await peer.close()
    await service.close()
  }
})
