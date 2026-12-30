import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function start(page: Page, projects: number[]) {
  const member = { id: 7, name: '小林', role: '开发工程师', projects }
  const all = [
    { id: 1, name: '客户端' },
    { id: 2, name: '数据中心' },
  ]
  const now = Date.now()
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: member.id } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    if (path.endsWith('/sync')) {
      const visible = all.filter((p) => member.projects.includes(p.id))
      const data: Workspace = {
        actor: member.id,
        members: [member],
        projects: visible,
        seen: {},
        issues: visible.map((p) => ({
          id: 10 + p.id,
          project: p.id,
          title: p.name + '超时',
          owner: member.id,
          reporter: member.id,
          description: '',
          state: 0,
          priority: 1,
          module: 0,
          version: 0,
          environment: 0,
          tags: [],
          followers: [],
          created: now,
          updated: now,
          history: [],
          rev: 1,
        })),
      }
      return route.fulfill({ json: { type: 'reset', cursor: 'projects', ...data } })
    }
    return route.abort()
  })
  await page.goto('/')
  await expect(button(page, '切换项目')).toHaveText(projects.includes(1) ? '客户端' : '数据中心')
  return member
}

test('the first detail in the only visible project preserves personal scope and search', async ({ page }) => {
  const member = await start(page, [2])
  await page.locator('.issue-scopes button').filter({ hasText: '我负责的' }).click()
  const search = page.getByLabel('搜索缺陷')
  await search.fill('超时')
  await button(page, '数据中心超时').click()
  await expect(page.locator('.issue-title')).toHaveText('数据中心超时')
  await button(page, '关闭').click()
  await expect(page.locator('h1')).toHaveText('我负责的')
  await expect(search).toHaveValue('超时')

  member.projects = [1, 2]
  await page.reload()
  await expect(button(page, '切换项目')).toHaveText('数据中心')
  await button(page, '质量分析').click()
  await button(page, '统计分析').click()
  await page.evaluate(() => (location.hash = '11'))
  await expect(page.locator('.issue-title')).toHaveText('客户端超时')
  await expect(page.locator('.crumbs')).toContainText('客户端')
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 客户端')
})

test('an unavailable remembered project is replaced without resetting analytics on detail open', async ({ page }) => {
  const member = await start(page, [1, 2])
  await button(page, '切换项目').click()
  await page.locator('.menu-item').filter({ hasText: '数据中心' }).click()
  await expect(button(page, '切换项目')).toHaveText('数据中心')
  member.projects = [1]
  await page.reload()
  await button(page, '质量分析').click()
  await button(page, '统计分析').click()
  await button(page, '近 30 天').click()
  await page.evaluate(() => (location.hash = '11'))
  await expect(page.locator('.issue-title')).toHaveText('客户端超时')
  await button(page, '关闭').click()
  await expect(button(page, '近 30 天')).toHaveAttribute('aria-pressed', 'true')
  member.projects = [1, 2]
  await page.reload()
  await expect(button(page, '切换项目')).toHaveText('客户端')
})

for (const mode of ['draft', 'detail']) {
  test('revoking access during a ' + mode + ' does not switch back on regrant', async ({ page }) => {
    const member = await start(page, [1, 2])
    if (mode === 'draft') {
      await button(page, '新建缺陷').click()
      await page.getByPlaceholder('简要描述遇到的问题').fill('客户端草稿')
    } else {
      await button(page, '客户端超时').click()
      await expect(page.locator('.issue-title')).toHaveText('客户端超时')
    }
    member.projects = [2]
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.crumbs')).toContainText('数据中心')
    if (mode === 'draft') {
      await expect(page.getByRole('alert')).toContainText('项目权限已变更')
      await expect(page.getByLabel('缺陷标题')).toHaveValue('客户端草稿')
      await expect(button(page, '创建缺陷')).toHaveCount(0)
      page.once('dialog', (dialog) => dialog.accept())
      await button(page, '关闭').click()
    } else {
      await expect(page).toHaveURL(/\/$/)
    }
    await button(page, '切换项目').click()
    member.projects = [1, 2]
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.menu-item')).toHaveText(['客户端', '数据中心'])
    await expect(button(page, '切换项目')).toHaveText('数据中心')
    await expect(page.locator('.issue-title')).toHaveCount(0)
    await page.reload()
    await expect(button(page, '切换项目')).toHaveText('数据中心')
  })
}
