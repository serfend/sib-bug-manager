import { expect, test, type Page } from '@playwright/test'
import { api, createIssue, login, password } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('nested navigation and live project write limits stay in sync in two sessions', async ({ page, browser }, info) => {
  const admin = await login(page)
  const project = async (name: string) => (await (await page.request.post(api + 'changes', {
    data: { kind: 'project', name },
  })).json()).result as number
  const first = await project('智能终端')
  const second = await project('设备云平台')
  const invite = await page.request.post(api + 'admin/invites', { data: { project: first, role: '测试工程师' } })
  const peer = await browser.newPage()
  try {
    const join = await peer.request.post(api + 'auth/register', {
      data: { code: (await invite.json()).code, name: '沈悦', login: 'yue-scoped', password },
    })
    const { member } = await join.json()
    for (const [index, title] of [
      '设备升级完成后版本号未刷新', '历史记录列表缺少最后一次同步时间', '低电量提醒在充电后仍然显示',
      '切换网络后设备状态未恢复', '蓝牙重连时偶发配对超时', '首次启动后语言设置未保存',
    ].entries()) {
      const id = await createIssue(page, title, { priority: index % 4, owner: index % 2 ? admin : member }, first)
      if (index % 3) await page.request.post(api + 'changes', {
        data: { kind: 'edit', targets: [{ id, rev: 1 }], fields: { state: 1 } },
      })
    }
    await page.goto('/team#project=' + first)
    await expect(button(page, '切换项目')).toHaveText('智能终端')
    await expect(page.locator('tbody tr')).toHaveCount(6)
    await page.screenshot({ path: info.outputPath('navigation.png') })
    await expect(button(page, '测试计划')).toHaveCount(0)
    await button(page, '测试验证').click()
    await expect(button(page, '测试计划')).toBeVisible()
    await page.reload()
    await expect(button(page, '测试验证')).toHaveAttribute('aria-expanded', 'false')
    await button(page, '测试验证').press('Enter')
    await button(page, '测试计划').click()
    await expect(button(page, '测试计划')).toHaveAttribute('aria-current', 'page')
    await button(page, '缺陷跟踪').click()
    await page.goBack()
    await expect(button(page, '缺陷跟踪')).toHaveAttribute('aria-expanded', 'true')

    await peer.goto('/team')
    await expect(button(peer, '新建缺陷')).toBeVisible()
    await expect(button(peer, '用户管理')).toHaveCount(0)
    await button(page, '业务管理').click()
    await button(page, '权限管理').click()
    await page.getByRole('tab', { name: '权限管理' }).click()
    await button(page, '查看 沈悦 的权限').click()
    await button(page, '编辑权限').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: '设备云平台' }).check()
    await dialog.getByLabel('智能终端 缺陷权限').selectOption('read')
    await dialog.getByLabel('设备云平台 测试权限').selectOption('read')
    await dialog.getByLabel('设备云平台 测试权限').blur()
    await dialog.screenshot({ path: info.outputPath('edit-access.png') })
    await button(page, '保存权限').click()
    await expect(dialog).toBeHidden()
    await expect(peer.locator('.heading .access-level')).toHaveText('只读')
    await expect(button(peer, '新建缺陷')).toHaveCount(0)
    await expect(page.getByRole('row').filter({ hasText: '智能终端' })).toContainText('只读')
    await page.getByLabel('筛选项目权限').selectOption('limited')
    await expect(page.getByRole('row')).toHaveCount(3)
    await page.mouse.move(0, 0)
    await page.screenshot({ path: info.outputPath('access.png') })
    await button(peer, '测试验证').click()
    await button(peer, '测试计划').click()
    await expect(button(peer, '新建计划')).toBeVisible()
    await peer.goto('/team#project=' + second)
    await expect(button(peer, '切换项目')).toHaveText('设备云平台')
    await expect(button(peer, '新建缺陷')).toBeVisible()
    await button(peer, '测试计划').click()
    await expect(button(peer, '新建计划')).toHaveCount(0)
    await peer.setViewportSize({ width: 390, height: 844 })
    await button(peer, '展开导航').click()
    await expect(button(peer, '质量分析')).toHaveAttribute('aria-expanded', 'false')
    await expect(button(peer, '统计分析')).toHaveCount(0)
    await expect(button(peer, '测试计划')).toBeInViewport()
    await peer.mouse.move(380, 400)
    await peer.screenshot({ path: info.outputPath('mobile.png'), animations: 'disabled' })
    await button(peer, '用例库').click()
    await expect(peer.locator('h1')).toHaveText('用例库')
    await expect(button(peer, '新建库用例')).toHaveCount(0)
  } finally {
    await peer.close()
  }
})
