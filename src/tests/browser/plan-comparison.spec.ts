import { expect, test, type Page } from '@playwright/test'
import type { ArchivedPlan, Issue } from '../../shared/workspace-types'

const first = {
  version: 1, name: '面板复核', steps: '确认编号\n' + 'A'.repeat(240), expected: '编号一致', conclusion: '',
}

async function openHistory(page: Page, plans: ArchivedPlan[], role = '观察员') {
  const time = Date.now()
  const writes: string[] = []
  await page.route('**/team/api/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith('/auth/status')) return route.fulfill({ json: { member: 1 } })
    if (url.pathname.endsWith('/events')) return route.fulfill({ status: 204 })
    if (url.pathname.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    if (url.pathname.endsWith('/sync')) {
      const issue: Issue = {
        id: 42, project: 1, title: '方案版本复核', description: '', reporter: 2, owner: 2, state: 0,
        priority: 2, module: 0, version: 0, environment: 0, tags: [], followers: [], created: time,
        updated: time, rev: plans.length + 1, planVersion: plans.at(-1)?.version,
        history: plans.map((archivedPlan) => ({
          user: 2, time, archivedPlan, action: '归档了验证方案 V' + archivedPlan.version,
        })),
      }
      const data = { cursor: 'plans-' + issue.rev, issues: [issue] }
      if (url.searchParams.has('cursor')) return route.fulfill({ json: { type: 'delta', ...data } })
      return route.fulfill({ json: {
        type: 'reset', ...data, actor: 1, seen: {}, projects: [{ id: 1, name: '客户端' }],
        members: [
          { id: 1, name: '复核员', role, projects: [1] },
          { id: 2, name: '归档员', role: '项目管理员' },
        ],
      } })
    }
    if (request.method() === 'POST') writes.push(url.pathname)
    return route.abort()
  })
  await page.goto('/#42')
  const archive = page.getByRole('region', { name: '验证方案' })
  await archive.locator('.plan-toggle').click()
  const comparison = archive.locator('.plan-comparison')
  return {
    archive, writes, comparison, summary: comparison.locator('summary'),
    version: archive.getByRole('combobox', { name: '历史版本' }),
  }
}

test('an observer can compare a non-adjacent source, additions and clears at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const second = { ...first, version: 2, name: '另一个方案' }
  const third = {
    ...first, version: 3, basedOn: 1, steps: '复查编号\n' + 'B'.repeat(240), expected: '', conclusion: '符合要求',
  }
  const { archive, comparison, summary, version, writes } = await openHistory(page, [first, second, third])
  await expect(archive.getByRole('button', { name: /新建方案|另存为新版/ })).toHaveCount(0)
  await expect(summary).toContainText('V1 → V3')
  await summary.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(comparison.locator('dt')).toHaveText(['验证步骤 · 修改', '预期结果 · 清空', '实际结论 · 新增'])
  await expect(comparison.locator('dd')).toContainText([
    first.steps, third.steps, first.expected, '已清空', '未填写', third.conclusion,
  ])
  await expect(comparison.locator('dd').first()).toHaveCSS('white-space', 'pre-wrap')
  await expect(archive.locator('.plan-content > dl')).toBeHidden()
  await page.evaluate(() => document.fonts.ready)
  expect(await page.locator('.drawer .dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)

  await version.selectOption('2')
  await expect(summary).toContainText('V1 → V2')
  await expect(comparison.locator('dt')).toHaveText(['方案名称 · 修改'])
  await expect(comparison.locator('dd')).toContainText([first.name, second.name])
  await summary.click()
  await expect(archive.locator('.plan-content > dl')).toBeVisible()
  await version.selectOption('1')
  await expect(summary).toHaveCount(0)
  await expect(archive.getByText('暂无可对比的上一版')).toBeVisible()
  await expect(archive.locator('.plan-content > dl')).toContainText(first.steps)
  expect(writes).toEqual([])
})

test('comparison tracks the latest plan across gaps and keeps an explicit selection on sync', async ({ page }) => {
  const third = { ...first, version: 3, name: '新版复核' }
  const plans: ArchivedPlan[] = [first, third]
  const { archive, comparison, summary, version } = await openHistory(page, plans, '测试工程师')
  const sync = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await summary.click()
  await expect(summary).toContainText('V1 → V3')
  await expect(comparison.locator('dd')).toContainText([first.name, third.name])

  plans.push({ ...third, version: 4 })
  await sync()
  await expect(version).toHaveValue('4')
  await expect(summary).toContainText('V3 → V4')
  await expect(comparison.getByText(/无差异/)).toBeVisible()
  await expect(comparison.locator('dt')).toHaveCount(0)

  await version.selectOption('3')
  plans.push({ ...first, version: 5, basedOn: 1, conclusion: '待补充' })
  await sync()
  await expect(version.locator('option').first()).toContainText('V5')
  await expect(version).toHaveValue('3')
  await expect(summary).toContainText('V1 → V3')
  await expect(comparison.locator('dd')).toContainText([first.name, third.name])
  await archive.getByRole('button', { name: '另存为新版' }).click()
  const form = page.getByRole('dialog', { name: '另存为新版 · 基于 V3' })
  await expect(form.getByLabel('方案名称')).toHaveValue(third.name)
})
