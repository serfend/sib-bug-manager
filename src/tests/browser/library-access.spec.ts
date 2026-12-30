import { expect, test, type Page } from '@playwright/test'
import { api, login } from './account'
import { chooseMember } from './member-picker'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function change(page: Page, input: object) {
  const response = await page.request.post(api + 'changes', { data: input })
  expect(response.ok()).toBeTruthy()
  return (await response.json()).result as number
}

test('independent library grants, same-code keyboard lookup and open-history revocation', async ({ page, browser }) => {
  const admin = await login(page)
  const reader = await browser.newPage()
  const stamp = Date.now().toString(36)
  const code = 'AUTH-' + stamp
  try {
    const member = await login(reader, 'chen')
    const libraries: number[] = []
    for (const suffix of ['甲', '乙']) {
      const project = await change(page, { kind: 'project', name: '私有' + suffix + stamp })
      libraries.push(project)
      await change(page, { kind: 'testPlan', action: 'create', project, name: '未公开计划' + stamp })
      await change(page, { kind: 'testLibrary', project, action: 'save', fields: {
        code, title: '授权标题' + suffix + stamp, module: '授权目录' + suffix + stamp, maintainer: admin,
        caseType: '功能测试', importance: 1, automated: false, precondition: '', notes: '授权备注' + stamp,
        steps: [{ description: '只读步骤', expected: '可见' }],
      } })
    }
    const [first, second] = libraries
    const grant = (project: number, access: string, rev: number) => change(page,
      { kind: 'testLibrary', action: 'access', member, project, access, rev })
    const query = api + 'test-library/search?q=' + code
    const results = async () => (await reader.request.get(query)).json()
    expect(await results()).toEqual({ items: [], more: false })
    await page.goto('/#project=' + first)
    await button(page, '测试验证').click()
    await button(page, '用例库').click()
    await button(page, '库权限').click()
    await expect(page.getByRole('dialog', { name: '库权限' })).toContainText('私有甲' + stamp)
    await chooseMember(page, '授权成员', '陈良')
    await page.getByLabel('访问级别').selectOption('read')
    await page.screenshot({ path: test.info().outputPath('library-access.png'), animations: 'disabled' })
    await button(page, '保存库权限').click()
    await expect(button(page, '库权限')).toBeFocused()
    await button(page, '新建库用例').click()
    await button(page, '维护人').click()
    const search = page.getByRole('searchbox', { name: '搜索维护人' })
    await search.fill('陈良')
    await expect(page.getByRole('dialog', { name: '维护人' })).toContainText('没有匹配的项目成员')
    await search.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: '新建库用例' })).toBeHidden()
    expect((await results()).items.map((item: { project: number }) => item.project)).toEqual([first])
    await grant(second, 'read', 0)
    const workspace = await (await reader.request.get(api + 'workspace')).json()
    expect(JSON.stringify(workspace)).not.toContain(stamp)
    expect(JSON.stringify(await results())).not.toContain('授权备注')
    const plan = { kind: 'testLibrary', project: second, action: 'plan', rev: 1, planId: 1, items: [{ id: 1, version: 1 }] }
    expect((await reader.request.post(api + 'changes', { data: plan })).status()).toBe(403)

    await reader.goto('/')
    await expect(button(reader, '全局搜索')).toBeVisible()
    await reader.setViewportSize({ width: 360, height: 800 })
    await reader.route('**/test-library/search?*', (route) => route.abort(), { times: 1 })
    await button(reader, '全局搜索').click()
    const input = reader.getByRole('combobox', { name: '全局搜索' })
    await input.fill(code)
    await button(reader, '重试库检索').click()
    const options = reader.getByRole('option').filter({ hasText: code })
    await expect(options).toHaveCount(2)
    await expect(options.first()).toContainText('共享库 #' + first)
    await expect(options.last()).toContainText('共享库 #' + second)
    await input.press('ArrowDown')
    await expect(options.last()).toHaveAttribute('aria-selected', 'true')
    await reader.screenshot({ path: test.info().outputPath('library-finder-mobile.png'), animations: 'disabled' })
    await input.press('Enter')
    const history = reader.getByRole('dialog', { name: '版本历史' })
    await expect(history).toContainText('授权标题乙' + stamp)
    await expect(history).toContainText('只读步骤')
    await expect(history.getByRole('region', { name: '版本追溯' })).toHaveCount(0)
    await expect(reader.locator('body')).not.toContainText('未公开计划' + stamp)
    await expect(button(reader, '新建库用例')).toHaveCount(0)
    await expect(button(reader, '库权限')).toHaveCount(0)
    await expect(reader.getByLabel('切换测试计划')).toHaveCount(0)
    await expect(button(reader, '新建计划')).toHaveCount(0)
    await expect.poll(() => reader.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    await grant(second, 'none', 1)
    await expect(history).toHaveCount(0, { timeout: 12000 })
    await expect(reader.locator('body')).not.toContainText('授权目录乙' + stamp)
    expect((await reader.request.get(api + 'test-library?project=' + second + '&id=1')).status()).toBe(403)
    await button(reader, '全局搜索').click()
    await input.fill(code)
    await expect(options).toHaveCount(1)
    await grant(first, 'inherit', 1)
    await expect(options).toHaveCount(0, { timeout: 12000 })
    await expect(reader.getByRole('dialog', { name: '全局搜索' })).not.toContainText('授权标题')
    expect(await results()).toEqual({ items: [], more: false })
  } finally {
    await reader.close()
  }
})
