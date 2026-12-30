import { test, expect } from '@playwright/test'
import { api, login, createIssue } from './account'

test('return to release risks restores the exact page and reconciles new results and duplicate counts', async ({ page }, info) => {
  const owner = await login(page)
  async function change(data: object) {
    const response = await page.request.post(api + 'changes', { data })
    expect(response.ok()).toBeTruthy()
    return (await response.json()).result as number
  }
  const project = await change({ kind: 'project', name: '风险回查' })
  const planId = await change({ kind: 'testPlan', project, action: 'create', name: '登录回归', details: {
    targetVersion: 0, owner, category: '发布测试', state: '进行中', summary: '',
    startDate: '', dueDate: '', actualEnd: '',
  } })
  for (let i = 1; i <= 21; i++) {
    await change({ project, kind: 'testPlan', planId, action: 'saveCase', rev: i,
      fields: { code: 'LOGIN-' + i, title: '登录回归场景 ' + i, priority: 0, module: '' } })
  }
  const primary = await createIssue(page, '登录入口不可用', { version: 0, priority: 1 }, project)
  const source = await createIssue(page, '登录入口失效', { version: 0, priority: 1 }, project)
  const duplicate = (action: string, rev: number) => change({
    project, kind: 'duplicate', action, targets: [{ id: source, rev }, { id: primary, rev }],
  })
  await duplicate('merge', 1)
  await page.goto('/#project=' + project)
  const overview = page.getByRole('button', { name: '项目概览', exact: true })
  await overview.click()
  await expect(page.locator('.overview-issue')).toHaveCount(1)
  await page.getByRole('button', { name: '质量分析', exact: true }).click()
  await page.getByRole('button', { name: /^版本(管理|风险)$/ }).click()
  await page.getByRole('button', { name: '关键未测 21' }).click()
  await page.getByRole('button', { name: '下一页明细' }).click()
  const entry = page.locator('.rc-row').filter({ hasText: 'LOGIN-21' })
  await entry.click()
  await expect(page.locator('.plan-case')).toHaveCount(1)
  await expect(page.locator('.plan-case')).toContainText('LOGIN-21')
  await page.goBack()
  await expect(entry).toBeFocused()
  await page.screenshot({ path: info.outputPath('review-return.png'), animations: 'disabled' })
  await entry.click()
  const back = page.getByRole('button', { name: /^返回版本(管理|风险)$/ })
  await expect(back).toBeVisible()
  await change({ project, kind: 'testPlan', planId, action: 'execute', rev: 22, caseId: 21, result: 1 })
  await duplicate('undo', 2)
  await back.click()
  await expect(page.getByRole('button', { name: '关键未测 20' })).toHaveAttribute('aria-expanded', 'true')
  await expect(entry).toHaveCount(0)
  await expect(page.locator('.rc-row')).toHaveCount(20)
  await overview.click()
  await expect(page.locator('.overview-issue')).toHaveCount(2)
})
