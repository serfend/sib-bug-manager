import { expect, test } from '@playwright/test'
import { fixtureStore } from '../fixtures/store.mjs'
import { createIssue, login } from './account'

test('quick suspension, custom reminders, cancellation and resume survive refresh', async ({ page }, info) => {
  await login(page)
  const id = await createIssue(page, 'GS1 低温重启，等待新批次样机复测')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/#' + id)
  await button('转为挂起').click()
  const plan = page.locator('.wake-info')
  await expect(plan.locator('.wake-dates span')).toHaveText(['第 7 天', '第 15 天', '第 31 天'])
  await expect(plan).toContainText('创建人')
  await expect(page.locator('.ticket-current .status')).toHaveText('挂起')
  await page.evaluate(() => document.fonts.ready)
  await page.locator('.ticket-progress').screenshot({ path: info.outputPath('progress.png'), animations: 'disabled' })
  await page.getByRole('dialog').screenshot({ path: info.outputPath('suspended.png'), animations: 'disabled' })
  await button('设置提醒').click()
  const editor = page.getByRole('dialog', { name: '设置挂起提醒' })
  await editor.screenshot({ path: info.outputPath('reminders.png'), animations: 'disabled' })
  const days = editor.getByRole('spinbutton')
  await days.nth(1).fill('7')
  await expect(button('保存提醒')).toBeDisabled()
  await expect(editor.getByRole('alert')).toContainText('不能重复')
  await days.nth(1).fill('10')
  await button('移除第 3 次提醒').click()
  await button('添加提醒').click()
  await days.nth(2).fill('20')
  await button('保存提醒').click()
  await expect(editor).toBeHidden()
  await page.reload()
  await expect(plan.locator('.wake-dates span')).toHaveText(['第 7 天', '第 10 天', '第 20 天'])
  await page.setViewportSize({ width: 320, height: 740 })
  await button('设置提醒').click()
  await expect(editor).toBeVisible()
  expect(await editor.locator('.dialog-body').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await editor.screenshot({ path: info.outputPath('mobile.png'), animations: 'disabled' })
  await button('恢复默认').click()
  await expect(days.nth(2)).toHaveValue('31')
  await editor.getByRole('switch').uncheck()
  await button('保存提醒').click()
  await expect(plan).toContainText('提醒已关闭')
  await button('恢复处理').click()
  await expect(plan).toHaveCount(0)
  await expect(page.locator('.ticket-current .status')).toHaveText('处理中')
  await button('流转与指派').click()
  const handoff = page.getByRole('dialog', { name: '工单流转' })
  await handoff.getByLabel('流转状态').selectOption({ label: '挂起' })
  await handoff.getByRole('spinbutton').first().fill('2')
  await button('确认流转').click()
  await expect(plan.locator('.wake-dates span')).toHaveText(['第 2 天', '第 15 天', '第 31 天'])
  await expect(plan).toContainText('负责人')
})

test('an offline owner can open an older unread reminder and resume the ticket', async ({ page }, info) => {
  const store = fixtureStore()
  try {
    const actor = store.getMembers()[0]
    const id = store.mutate({ kind: 'create', actor: actor.id, project: 1,
      fields: { title: 'GS1 低温重启，等待新批次样机复测', owner: actor.id } })
    store.mutate({ kind: 'edit', actor: actor.id, project: 1, fields: { state: 4 }, targets: [{ id, rev: 1 }] })
    const issue = store.getIssue(id)
    const day = 86400000
    const since = Date.now() - 9 * day
    issue.created = issue.updated = issue.suspension.since = since
    issue.suspension.next = since + 7 * day
    for (const event of issue.history) event.time = since
    store.saveIssue(issue)
    store.wakeSuspensions(since + 7 * day)
    await page.route('**/team/api/**', route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: actor.id } })
      if (path.endsWith('/events')) return route.fulfill({ status: 204 })
      if (path.endsWith('/sync')) {
        return route.fulfill({ json: { type: 'reset', cursor: 'reminder', ...store.snapshot(actor) } })
      }
      if (path.endsWith('/changes')) return route.fulfill({ json: { result: store.mutate(request.postDataJSON()) } })
      if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
      return route.abort()
    })
    await page.goto('/')
    await page.getByRole('button', { name: '消息中心' }).press('Enter')
    const inbox = page.getByRole('dialog', { name: '消息中心' })
    const reminder = inbox.locator('.message').filter({ hasText: '挂起提醒 · 第 7 天' })
    const unread = reminder.getByRole('img', { name: '未读' })
    await expect(unread).toBeVisible()
    await reminder.screenshot({ path: info.outputPath('notification.png'), animations: 'disabled' })
    await inbox.getByRole('button', { name: '全部已读' }).click()
    await expect(unread).toHaveCount(0)
    await reminder.click()
    await expect(page.locator('.wake-dates span')).toHaveText(['第 7 天已提醒', '第 15 天', '第 31 天'])
    await page.locator('.ticket-progress').screenshot({ path: info.outputPath('delivered.png'), animations: 'disabled' })
    await page.getByRole('button', { name: '恢复处理' }).click()
    await expect(page.locator('.ticket-current .status')).toHaveText('处理中')
    expect(store.getIssue(id).suspension).toBeUndefined()
  } finally {
    store.close()
  }
})
