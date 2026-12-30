import { expect, test } from '@playwright/test'
import { api, createIssue, login } from './account'

test('one defect in two modules and a run is counted once, copy starts clean and unlink stays scoped', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await login(page)
  const title = '关联证据测试'
  const issueId = await createIssue(page, title)
  const key = 'SIB-' + issueId
  const call = async (data: object) => {
    const response = await page.request.post(api + 'changes', { data: { project: 1, kind: 'testPlan', ...data } })
    expect(response.ok()).toBeTruthy()
    return (await response.json()).result
  }
  const name = '多关联计划'
  const planId = await call({ action: 'create', name })
  for (const [i, code] of ['A-01', 'B-01'].entries()) {
    await call({ action: 'saveCase', planId, rev: i + 1, fields: { code, title: '追溯 ' + code, module: code[0] } })
  }
  await call({ action: 'execute', planId, rev: 3, caseId: 1, result: 4, note: '仅首轮失败' })
  await call({ action: 'execute', planId, rev: 4, caseId: 1, result: 0 })
  await page.goto('/')
  await button('测试验证').click()
  await button('测试评审').click()
  await button('评审 ' + name).click()
  await button('执行用例').click()
  for (const code of ['A-01', 'B-01']) {
    await button('关联缺陷 ' + code).click()
    if (code === 'A-01') {
      await expect(page.locator('.case-links option')).toHaveCount(2)
      await page.getByLabel('关联范围').selectOption('1')
    }
    await page.getByLabel('关联已有缺陷').fill(key)
    await button('关联 ' + key).click()
    await expect(button(key + ' · ' + title)).toBeVisible()
    await button('关闭').click()
    await expect(button('关联缺陷 ' + code)).toHaveText('1 个缺陷')
  }
  await button('关联缺陷').click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await button('计划报告').click()
  await expect(page.locator('.report-totals dd')).toHaveText(['2', '2', '1', '1'])
  await expect(page.locator('.module-count').filter({ hasText: '跨模块' })).toContainText('1 个缺陷')
  await button('查看计划文档').click()
  await button('计划操作').click()
  await button('复制计划').click()
  await page.getByLabel('计划名称').fill('新一轮计划')
  await button('保存').click()
  await expect(page.getByLabel('切换测试计划').locator('option:checked')).toHaveText('新一轮计划')
  await button('发起评审').click()
  await expect(button('执行历史 A-01')).toHaveText('0')
  await expect(button('关联缺陷 B-01')).toHaveText('0 个缺陷')
  await page.getByLabel('切换测试计划').selectOption({ label: name })
  await button('执行用例').click()
  await button('关联缺陷 B-01').click()
  await button('解除关联 ' + key + ' 当前用例').click()
  await expect(page.locator('.case-links')).toContainText('暂无关联缺陷')
  await button('关闭').click()
  await expect(button('关联缺陷 A-01')).toHaveText('1 个缺陷')
  await expect(button('关联缺陷 B-01')).toHaveText('0 个缺陷')
  await button('执行历史 A-01').click()
  await expect(page.locator('.case-history')).toContainText('仅首轮失败')
  const snapshot = await (await page.request.get(api + 'workspace')).json()
  const issue = snapshot.issues.find((i: { id: number }) => i.id === issueId)
  expect(issue.testLink).toEqual({ planId, caseId: 1, run: 1 })
  expect(issue.testLinks).toBeUndefined()
})
