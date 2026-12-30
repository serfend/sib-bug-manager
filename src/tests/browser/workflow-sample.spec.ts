import { expect, test } from '@playwright/test'
import { api, createIssue, login } from './account'
import { archiveInput } from '../fixtures/verification-plan.mjs'

test('synthetic GS3 counts reconcile across the execution list, defects and report', async ({ page }, info) => {
  await login(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const change = async (data: object) => {
    const response = await page.request.post(api + 'changes', { data })
    expect(response.ok()).toBeTruthy()
    return (await response.json()).result as number
  }
  const project = await change({ kind: 'project', name: '合成计数验收', workflow: 'scrum' })
  const plan = (data: object) => change({ kind: 'testPlan', project, ...data })
  const planId = await plan({ action: 'create', name: '八模块回归' })
  for (let i = 1; i <= 121; i++) {
    await plan({ planId, action: 'saveCase', rev: i, fields: {
      code: 'TEST-' + i, module: '模块 ' + (i % 8 + 1), title: '合成用例 ' + i,
    } })
  }
  await plan({ planId, action: 'bulk', rev: 122, caseIds: Array.from({ length: 39 }, (_, i) => i + 1),
    patch: { result: 1 } })
  await plan({ planId, action: 'execute', rev: 123, caseId: 40, result: 2 })
  for (let i = 0; i < 9; i++) {
    const id = await createIssue(page, '合成缺陷 ' + i, { testLinks: [{ planId, caseId: i + 1 }] }, project)
    if (i < 2) continue
    if (i >= 4) await change(archiveInput(id, 1))
    await change({ kind: 'edit', project, targets: [{ id, rev: i < 4 ? 1 : 2 }], fields: { state: i < 4 ? 6 : 3 } })
  }
  await createIssue(page, '非计划对照项', {}, project)
  await page.goto('/#project=' + project)
  await expect(button('切换项目')).toHaveText('合成计数验收')
  await button('测试验证').click()
  await button('测试计划').click()
  await button('发起评审').click()
  await button('执行用例').click()
  await expect(page.locator('.plan-case')).toHaveCount(121)
  await expect(page.locator('.plan-progress')).toContainText('通过率 32.23%')
  await expect(page.locator('.plan-progress')).toContainText('已测 40 / 121')
  await button('关联缺陷').click()
  await expect(page.locator('tbody tr')).toHaveCount(9)
  await button('计划报告').click()
  await expect(page.locator('.report-totals dd')).toHaveText(['121', '81', '40', '9'])
  await expect(page.locator('.module-count')).toHaveCount(8)
  for (const [label, count, percent] of [['通过', 39, '32.23%'], ['跳过', 1, '0.83%'], ['未测', 81, '66.94%']]) {
    await expect(button('执行结果分布：' + label + ' ' + count + '，' + percent)).toBeVisible()
  }
  for (const [label, count] of [['新提交', 2], ['已拒绝', 2], ['关闭', 5]] as const) {
    await page.getByRole('button', { name: '缺陷状态分布：' + label + ' ' + count }).click()
    await expect(page.locator('.report-detail button')).toHaveCount(count)
    await button('关闭').click()
  }
  await page.screenshot({ path: info.outputPath('sample-report.png') })
})
