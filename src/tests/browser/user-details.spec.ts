import { expect, test } from '@playwright/test'
import { api, createIssue, login, password } from './account'

test('user details connect co-owned issues, personal activity, project scope and permissions', async ({ page, browser }) => {
  const admin = await login(page)
  const peer = await browser.newPage()
  try {
    const grant = await page.request.post(api + 'admin/invites', { data: { role: '开发工程师', project: 2 } })
    const name = '沈思语'
    const join = await peer.request.post(api + 'auth/register', {
      data: { name, login: 'details@example.com', password, code: (await grant.json()).code },
    })
    const { member } = await join.json()
    const scope = await page.request.post(api + 'admin/member', {
      data: { id: member, role: '开发工程师', projects: [1, 2], readOnly: { 1: 'tests' } },
    })
    expect(scope.ok()).toBeTruthy()
    const title = '协作复核导出记录'
    const id = await createIssue(page, title, { owner: admin, owners: [admin, member] }, 2)
    const ownTitle = '个人创建的同步记录'
    await createIssue(peer, ownTitle, { owner: admin })
    for (const [client, text] of [[peer, '已在客户端复核'], [page, '管理员的其他评论']] as const) {
      const response = await client.request.post(api + 'changes', {
        data: { kind: 'comment', project: 2, targets: [{ id }], text },
      })
      expect(response.ok()).toBeTruthy()
    }
    await page.goto('/team#project=1')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('业务管理').click()
    await button('用户管理').click()
    const search = page.getByRole('searchbox', { name: '搜索用户' })
    await search.fill(name)
    await button('查看用户 ' + name).click()
    const detail = page.getByRole('dialog', { name: '用户详情' })
    const tab = (name: string) => detail.getByRole('tab', { name, exact: true })
    const panel = detail.getByRole('tabpanel')
    await expect(tab('主页')).toHaveAttribute('aria-selected', 'true')
    await expect(panel).toContainText(title)
    await expect(panel).not.toContainText('管理员的其他评论')
    await detail.getByRole('button', { name: /已创建缺陷/ }).click()
    await expect(detail.locator('.profile-issue')).toContainText(ownTitle)
    await detail.getByRole('button', { name: /今天 · 2 条动态/ }).click()
    await expect(tab('动态')).toHaveAttribute('aria-selected', 'true')
    await expect(panel).not.toContainText('管理员的其他评论')
    await detail.getByLabel('动态类型').selectOption('comment')
    await detail.getByLabel('搜索缺陷动态').fill('复核')
    await expect(panel).not.toContainText(ownTitle)
    await panel.getByText('已在客户端复核').click()
    await expect(page.locator('.issue-title')).toHaveText(title)
    await page.locator('.drawer').getByRole('button', { name: '关闭', exact: true }).click()
    await expect(detail.getByLabel('搜索缺陷动态')).toHaveValue('复核')
    await tab('动态').press('ArrowRight')
    await expect(tab('项目')).toHaveAttribute('aria-selected', 'true')
    await panel.getByRole('checkbox').check()
    await expect(panel.getByRole('row')).toHaveCount(2)
    await button('数据中心 · 负责的未关闭缺陷 1').click()
    await expect(detail.getByLabel('按项目筛选')).toHaveValue('2')
    await expect(detail.locator('.profile-issue')).toContainText(title)
    await tab('权限').click()
    await expect(panel.getByRole('row').filter({ hasText: '客户端' })).toContainText('只读')
    await button('角色对比').click()
    await expect(page.getByRole('table', { name: '角色权限对比' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 320, height: 720 })
    for (const label of ['主页', '动态', '权限', '项目']) {
      await tab(label).click()
      await expect(tab(label)).toBeInViewport()
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    }
    await expect(panel.getByRole('checkbox')).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(detail).toHaveCount(0)
    await expect(search).toHaveValue(name)
    await button('查看 ' + name + ' 的授权项目').click()
    await expect(tab('项目')).toHaveAttribute('aria-selected', 'true')
    await button('进入项目 数据中心').click()
    await expect(page.locator('.crumbs')).toContainText('数据中心')
    await page.goBack()
    await expect(tab('项目')).toHaveAttribute('aria-selected', 'true')
    await page.setViewportSize({ width: 1280, height: 800 })
    await button('查看权限').click()
    await expect(button('查看 ' + name + ' 的权限')).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await peer.close()
  }
})
