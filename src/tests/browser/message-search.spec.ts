import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

async function openInbox(page: Page) {
  const seen = Date.now() - 60_000
  const latest = seen + 2000
  const issue = {
    owner: 1, reporter: 1, description: '仅在描述中', state: 0, priority: 2, module: 0, version: 0,
    environment: 0, tags: [], followers: [], created: seen - 2000, rev: 1,
  }
  const data: Workspace = {
    actor: 1,
    seen: { 1: seen },
    projects: [{ id: 1, name: '客户端' }, { id: 2, name: 'API 平台' }],
    members: [
      { id: 1, name: '吴丽', role: '项目管理员' },
      { id: 2, name: 'Alex', role: '开发工程师', projects: [2] },
    ],
    issues: [
      {
        ...issue, id: 420, project: 1, title: '本地加载', updated: latest + 1000,
        history: [
          { user: 3, time: seen - 1000, text: '@吴丽 参考 SIB-42 和 #42' },
          { user: 3, time: latest, action: '更新了优先级' },
          { user: 1, time: latest + 1000, text: '自己的回复' },
        ],
      },
      {
        ...issue, id: 42, project: 2, title: '导出 CSV', updated: seen + 1000,
        history: [
          { user: 2, time: seen, text: '@吴丽 请确认 Timeout' },
          { user: 2, time: seen + 1000, text: '修复完成' },
        ],
      },
    ],
  }
  const writes: number[] = []
  await page.route('**/team/api/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
    const reply = (json: object) => route.fulfill({ headers, json })
    if (request.method() === 'OPTIONS' || path.endsWith('/events')) return route.fulfill({ status: 204, headers })
    if (path.endsWith('/auth/status')) return reply({ member: data.actor })
    if (path.endsWith('/sync')) return reply({ type: 'reset', cursor: 'search', ...data })
    if (path.endsWith('/attachments')) return reply({ attachments: [] })
    if (path.endsWith('/changes')) {
      const { kind, through } = request.postDataJSON()
      expect(kind).toBe('seen')
      writes.push(through)
      data.seen[data.actor] = through
      return reply({ result: 0 })
    }
    return route.abort()
  })
  await page.goto('/')
  await page.getByRole('button', { name: '消息中心' }).press('Enter')
  const inbox = page.getByRole('dialog', { name: '消息中心' })
  const search = inbox.getByRole('searchbox', { name: '搜索消息' })
  return { inbox, search, rows: inbox.locator('.message'), writes, latest }
}

test('message search matches displayed fields and treats prefixed issue numbers as exact', async ({ page }) => {
  const { inbox, search, rows, writes } = await openInbox(page)
  await expect(inbox.getByRole('button', { name: '关闭' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(search).toBeFocused()
  for (const query of ['  sIb-42  ', '#42', 'csv', 'alEX', 'api 平台']) {
    await search.fill(query)
    await expect(rows).toHaveCount(2)
    await expect(rows).toContainText(['修复完成', '请确认 Timeout'])
  }
  await search.fill('  timeout ')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('请确认')
  await search.fill('优先级')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('更新了优先级')
  await search.fill('团队成员')
  await expect(rows).toHaveCount(2)
  await search.fill('评论了缺陷')
  await expect(rows).toHaveCount(3)
  for (const query of ['仅在描述中', '自己的回复']) {
    await search.fill(query)
    await expect(inbox.getByRole('status')).toHaveText('没有匹配的消息')
  }
  await search.fill('   ')
  await expect(rows).toHaveCount(4)
  expect(writes).toEqual([])
})

test('search combines with filters at 320px without narrowing mark all read or issue navigation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 })
  const { inbox, search, rows, writes, latest } = await openInbox(page)
  await search.fill('#42')
  await inbox.getByRole('button', { name: '未读 2 条' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('修复完成')
  await inbox.getByRole('button', { name: '提及我' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('请确认')
  await search.fill('no-match'.repeat(30))
  await expect(inbox.getByRole('status')).toHaveText('没有匹配的消息')
  await page.evaluate(() => document.fonts.ready)
  await expect.poll(() => inbox.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await search.press('Tab')
  await expect(inbox.getByRole('button', { name: '清空搜索' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await expect(rows).toHaveCount(2)
  await search.fill('timeout')
  await inbox.getByRole('button', { name: '全部已读' }).click()
  await expect(inbox.getByRole('button', { name: '未读 0 条' })).toBeVisible()
  expect(writes).toEqual([latest])
  await expect(inbox.getByRole('button', { name: '提及我', pressed: true })).toBeVisible()
  await expect(search).toHaveValue('timeout')
  await rows.press('Enter')
  await expect(page).toHaveURL(/#42$/)
  await expect(page.locator('.crumbs')).toContainText('API 平台')
  await expect(page.locator('.issue-title')).toHaveText('导出 CSV')
})

test('desktop activation does not treat message search as an unsaved draft', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sibDesktop', {
      value: {
        notify: async () => true,
        onActivate: (activate: (target: { issue: number }) => void) => {
          const open = () => activate({ issue: 420 })
          window.addEventListener('test-activate', open)
          return () => window.removeEventListener('test-activate', open)
        },
      },
    })
  })
  const { search } = await openInbox(page)
  const prompts: string[] = []
  page.on('dialog', async (dialog) => {
    prompts.push(dialog.message())
    await dialog.dismiss()
  })
  await search.fill('#42')
  await page.evaluate(() => window.dispatchEvent(new Event('test-activate')))
  expect(prompts).toEqual([])
  await expect(page.locator('.issue-title')).toHaveText('本地加载')
})
