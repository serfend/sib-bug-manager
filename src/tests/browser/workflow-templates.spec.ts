import { test, expect } from '@playwright/test'
import { login } from './account'

for (const workflow of ['kanban', 'scrum']) {
  test(workflow + ': create project, move a defect, verify board and acceptance counts', async ({ page }, info) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const kanban = workflow === 'kanban'
    const accepted = kanban ? '已发布' : '关闭'
    const name = '状态验收 ' + workflow
    const title = '跨状态追踪 ' + workflow
    await login(page)
    await page.goto('/')
    await button('切换项目').click()
    await button('新建项目').click()
    await page.getByLabel('项目名称').fill(name)
    await page.getByLabel('缺陷工作流').selectOption(workflow)
    const rules = page.locator('.workflow-rules summary')
    await expect(rules).toContainText((kanban ? '18' : '32') + ' 条流转 · 验收态：' + accepted)
    await button('创建项目').click()
    await expect(button('切换项目')).toHaveText(name)
    await button('新建缺陷').click()
    await page.getByPlaceholder('简要描述遇到的问题').fill(title)
    await button('创建缺陷').click()
    const status = page.locator('.flow .status')
    await expect(status).toHaveText('新提交')
    await expect(button('转为已发布')).toHaveCount(0)
    const accept = button(kanban ? '确认验收并发布' : '确认验收并关闭')
    if (kanban) await expect(accept).toHaveCount(0)
    else await expect(accept).toBeDisabled()
    for (const state of ['挂起', '已拒绝', '重新打开', '已修复']) {
      await button('转为' + state).click()
      await expect(status).toHaveText(state)
    }
    if (!kanban) {
      await button('转为已发布').click()
      await expect(status).toHaveText('已发布')
    }
    await expect(accept).toBeDisabled()
    await button('提交方案').click()
    await page.getByLabel('方案名称').fill('发布验证')
    await page.getByLabel('验证步骤').fill('复测发布行为')
    await button('提交并归档').click()
    await expect(accept).toBeEnabled()
    await page.reload()
    await expect(status).toHaveText(kanban ? '已修复' : '已发布')
    await accept.click()
    await expect(status).toHaveText(accepted)
    await button('关闭').click()
    await button('项目概览').click()
    await expect(rules).toContainText('验收态：' + accepted)
    await expect(page.locator('.metric')).toHaveCount(kanban ? 8 : 9)
    await expect(page.locator('.metric').filter({ hasText: accepted }).locator('b')).toHaveText('1')
    await button('缺陷跟踪').click()
    await button('缺陷管理').click()
    await button('看板').click()
    const board = page.getByRole('region', { name: '缺陷看板' })
    await expect(board.locator(':scope > [aria-label]')).toHaveCount(kanban ? 7 : 8)
    await expect(board.getByLabel(accepted, { exact: true })).toContainText(title)
    await page.screenshot({ path: info.outputPath('workflow-desktop.png') })
    await page.setViewportSize({ width: 390, height: 844 })
    await board.getByLabel(accepted, { exact: true }).scrollIntoViewIfNeeded()
    await expect(board.getByText(title, { exact: true })).toBeInViewport()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await page.screenshot({ path: info.outputPath('workflow-mobile.png') })
  })
}
