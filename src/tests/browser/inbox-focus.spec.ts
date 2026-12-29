import { expect, test, type Page } from '@playwright/test'
import type { Issue, Workspace } from '../../shared/workspace-types'

async function openInbox(page: Page) {
  const time = Date.now() - 60_000
  const issue: Issue = {
    id: 4, project: 1, title: '报表异常', owner: 1, reporter: 1, description: '',
    state: 0, priority: 2, module: 0, version: 0, environment: 0, tags: [], followers: [],
    created: time - 1000, updated: time, rev: 1,
    history: [
      { user: 2, time, text: '@吴丽 复核导出' },
      { user: 2, time, text: '@吴丽 复核预览' },
      { user: 2, time, text: '导出日志' },
    ],
  }
  const other: Issue = {
    ...issue, id: 5, title: '文件异常', updated: time + 1000,
    history: [{ user: 2, time: time + 1000, text: '@吴丽 导出失败' }],
  }
  const data: Workspace = {
    actor: 1, seen: { 1: time - 1000 }, issues: [issue], projects: [{ id: 1, name: '客户端' }],
    members: [
      { id: 1, name: '吴丽', role: '项目管理员' },
      { id: 2, name: '林航', role: '开发工程师', projects: [1] },
    ],
  }
  let incoming: Issue | undefined
  await page.route('**/team/api/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
    const reply = (json: object) => route.fulfill({ headers, json })
    if (request.method() === 'OPTIONS' || url.pathname.endsWith('/events'))
      return route.fulfill({ status: 204, headers })
    if (url.pathname.endsWith('/auth/status')) return reply({ member: data.actor })
    if (url.pathname.endsWith('/sync')) {
      const cursor = url.searchParams.get('cursor')
      if (!cursor) return reply({ type: 'reset', cursor: 'initial', ...data })
      if (incoming && cursor === 'initial') return reply({ type: 'delta', cursor: 'next', issues: [incoming] })
      return reply({ type: 'delta', cursor })
    }
    if (url.pathname.endsWith('/attachments')) return reply({ attachments: [] })
    return route.abort()
  })
  await page.goto('/')
  await page.getByRole('button', { name: '消息中心' }).press('Enter')
  const inbox = page.getByRole('dialog', { name: '消息中心' })
  const rows = inbox.locator('.message')
  const target = rows.filter({ hasText: '复核导出' })

  async function checkFocus(next: Issue, expected: string[]) {
    await inbox.getByRole('button', { name: '全部已读' }).press('Tab')
    await expect(target).toBeFocused()
    incoming = next
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(rows).toHaveCount(expected.length)
    await expect(rows).toContainText(expected)
    await expect(target).toBeFocused()
    // Locator.press would refocus the target and mask a focus jump.
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#4$/)
    await expect(page.locator('.issue-title')).toHaveText(issue.title)
  }
  return { inbox, rows, issue, other, checkFocus }
}

test('Enter still opens SIB-4 when a live SIB-5 message takes the first row', async ({ page }) => {
  const { other, checkFocus } = await openInbox(page)
  await checkFocus(other, ['SIB-5', '复核导出', '复核预览', '导出日志'])
})

test('same-millisecond comments keep distinct focus when more arrive on the same issue', async ({ page }) => {
  const { issue, checkFocus } = await openInbox(page)
  const time = issue.updated + 1000
  const next = {
    ...issue, updated: time, rev: issue.rev + 2,
    history: [...issue.history, { user: 2, time, text: '第一条追评' }, { user: 2, time, text: '第二条追评' }],
  }
  await checkFocus(next, ['第一条追评', '第二条追评', '复核导出', '复核预览', '导出日志'])
})

test('Enter preserves the focused search result when a new mention matches both filters', async ({ page }) => {
  const { inbox, rows, other, checkFocus } = await openInbox(page)
  await inbox.getByRole('searchbox', { name: '搜索消息' }).fill('导出')
  await inbox.getByRole('button', { name: '提及我' }).click()
  await expect(rows).toHaveCount(1)
  await checkFocus(other, ['SIB-5', '复核导出'])
})
