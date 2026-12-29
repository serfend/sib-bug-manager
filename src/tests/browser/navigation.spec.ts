import { expect, test, type Page } from '@playwright/test'
import { api, createIssue, login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const click = (page: Page, name: string) => button(page, name).click()

async function change(page: Page, data: object) {
  const response = await page.request.post(api + 'changes', { data })
  expect(response.ok()).toBeTruthy()
  return (await response.json()).result as number
}

async function sample(page: Page, name: string) {
  await login(page)
  const project = await change(page, { kind: 'project', name })
  const action = (args: object) => change(page, { kind: 'testPlan', project, ...args })
  const planId = await action({ action: 'create', name: '登录与访问' })
  await action({ action: 'saveCase', planId, rev: 1, fields: { code: 'QA-101', title: '登录后页面状态', module: '账号' } })
  await page.goto('/#project=' + project)
  await expect(button(page, '切换项目')).toHaveText(name)
  return { project, planId, action }
}

test('temporary cross-project search restores its results and the original report', async ({ page }) => {
  await sample(page, '导航搜索')
  const id = await createIssue(page, '搜索临时查看')
  await click(page, '统计分析')
  await click(page, '近 30 天')
  await click(page, '全局搜索')
  const input = page.getByRole('combobox', { name: '全局搜索' })
  await input.fill('SIB-' + id)
  await input.press('Enter')
  await expect(page.locator('.detail-project')).toHaveText('客户端')
  await expect(button(page, '切换项目')).toHaveText('导航搜索')
  await click(page, '关闭')
  await expect(input).toHaveValue('SIB-' + id)
  await page.goBack()
  await expect(input).toHaveCount(0)
  await expect(button(page, '近 30 天')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.crumbs')).toContainText('导航搜索')
  await page.goForward()
  await expect(input).toHaveValue('SIB-' + id)
  await expect.poll(() => page.evaluate(() => JSON.stringify(history.state))).not.toContain('SIB-')
})
