import { expect, test } from '@playwright/test'
import { api, createIssue, login } from './account'

test('compare duplicates, recover a stale pair, inspect provenance and undo without replacing later edits', async ({ page }, info) => {
  await login(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const change = async (data: object) => {
    const response = await page.request.post(api + 'changes', { data })
    expect(response.ok()).toBeTruthy()
    return (await response.json()).result as number
  }
  const name = '归并验收' + Date.now().toString(36)
  const project = await change({ kind: 'project', name, workflow: 'kanban' })
  const planId = await change({ kind: 'testPlan', project, action: 'create', name: '支付回归' })
  const primary = await createIssue(page, '提交订单后白屏', {}, project)
  const title = '提交订单后白屏（移动端）'
  const source = await createIssue(page, title, { testLink: { planId }, priority: 0 }, project)
  await change({ project, kind: 'comment', targets: [{ id: source }], text: '只在来源保留的评论' })
  const upload = await page.request.post(api + 'issues/' + source + '/attachments', {
    headers: { 'X-Sib-Filename': 'proof.txt', 'Content-Type': 'application/octet-stream' },
    data: Buffer.from('local fixture'),
  })
  expect(upload.status()).toBe(201)
  await page.goto('/#project=' + project)
  await expect(button('切换项目')).toHaveText(name)
  await button(title).click()
  const find = button('查找重复缺陷')
  await find.click()
  const search = page.getByRole('searchbox', { name: '查找主缺陷' })
  await expect(search).toBeFocused()
  await expect(page.locator('.dup-candidate')).toContainText('标题相似')
  await search.fill('SIB-' + primary)
  await page.locator('.dup-candidate').click()
  const from = page.getByRole('region', { name: '来源缺陷' })
  await expect(from).toContainText('评论 1 · 附件 1 · 关注 1')
  await expect(from).toContainText('支付回归')
  await expect(page.locator('.dup-impact')).toContainText('两项开放数：2 → 1')
  await page.keyboard.press('Escape')
  await expect(find).toBeFocused()
  await expect(page.locator('.dup-reference')).toHaveCount(0)

  await find.click()
  await page.locator('.dup-candidate').click()
  // Simulate a second operator after the preview and before this request reaches the server.
  let raced = false
  await page.route('**/team/api/changes', async (route) => {
    const request = route.request()
    if (!raced && request.method() === 'POST' && request.postDataJSON().kind === 'duplicate') {
      raced = true
      await change({ kind: 'edit', project, targets: [{ id: primary, rev: 1 }], fields: { priority: 1 } })
    }
    await route.continue()
  })
  await button('确认归并').click()
  await button('重新比对').click()
  await expect(page.getByRole('region', { name: '主缺陷' })).toContainText('P1')
  await page.setViewportSize({ width: 340, height: 740 })
  await expect.poll(() => page.locator('.dialog .dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.screenshot({ path: info.outputPath('duplicate-comparison-mobile.png'), animations: 'disabled' })
  await button('确认归并').click()
  await expect(page.locator('.dup-reference')).toContainText('主缺陷 SIB-' + primary)
  await expect(page.locator('.activity').first()).toContainText('归并至 SIB-' + primary)
  const comment = page.getByPlaceholder('添加评论…')
  await comment.fill('尚未发送')
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.locator('.dup-jump').click()
  await expect(comment).toHaveValue('尚未发送')
  await comment.clear()
  await page.locator('.dup-jump').click()
  await expect(page.locator('.issue-title')).toHaveText('提交订单后白屏')
  await expect(page.locator('.activity').filter({ hasText: '只在来源保留的评论' })).toHaveCount(0)
  await change({ kind: 'edit', project, targets: [{ id: source, rev: 2 }], fields: { description: '归并后追加' } })
  await page.locator('.dup-links summary').click()
  await page.locator('.dup-jump').click()
  await expect(page.locator('.description')).toContainText('归并后追加')
  await expect(button('预览 proof.txt')).toBeVisible()
  await page.setViewportSize({ width: 1366, height: 820 })
  await button('关闭').click()
  await expect(page.locator('.metric.m1 b')).toHaveText('1')
  await expect(page.locator('tr').filter({ hasText: title })).toContainText('重复')
  await button(title).click()
  await button('撤销归并').click()
  await button('确认撤销').click()
  await expect(find).toBeVisible()
  await expect(page.locator('.activity').first()).toContainText('撤销归并')
  await expect(page.locator('.description')).toContainText('归并后追加')
  await expect(page.locator('.activity').filter({ hasText: '只在来源保留的评论' })).toHaveCount(1)
  await expect(button('预览 proof.txt')).toBeVisible()
  await button('关闭').click()
  await expect(page.locator('.metric.m1 b')).toHaveText('2')
  await expect(page.locator('tbody .dup-mark')).toHaveCount(0)
})
