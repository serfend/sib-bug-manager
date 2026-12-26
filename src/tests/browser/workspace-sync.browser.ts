import { expect, test, type Page } from '@playwright/test'

import { createIssue, login } from './account'

test('all pages participate in search; SSE and a polling window receive only deltas', async ({ page, browser }) => {
  await login(page)
  for (let i = 0; i < 101; i++) await createIssue(page, '分页测试 ' + i)
  const peer = await browser.newPage()
  await login(peer, 'chen')
  const requests: string[] = []
  function watch(window: Page) {
    window.on('request', (req) => {
      const url = new URL(req.url())
      if (url.pathname === '/team/api/workspace' || url.pathname === '/team/api/sync') requests.push(req.url())
    })
  }
  watch(page)
  watch(peer)
  try {
    await peer.addInitScript(() => {
      Object.defineProperty(window, 'EventSource', { value: undefined })
    })
    await page.goto('/')
    await expect(page.locator('tbody tr').first()).toBeVisible()
    const host = new URL(requests[0]).origin
    const old = await page.request.get(host + '/team/api/workspace')
    const { issues } = await old.json()
    const rows = issues.filter((issue: { project: number }) => issue.project === 1)
    expect(rows.length).toBeGreaterThan(100)
    await expect(page.getByText('共 ' + rows.length + ' 条', { exact: true })).toBeVisible()
    const search = page.getByPlaceholder('搜索缺陷标题或编号')
    await search.fill(rows.at(-1).title)
    await expect(page.locator('tbody')).toContainText('SIB-' + rows.at(-1).id)
    await search.clear()
    await peer.goto(page.url())
    await expect(peer.locator('tbody tr').first()).toBeVisible()
    expect(requests.filter((path) => !new URL(path).search)).toHaveLength(2)
    expect(requests.every((path) => new URL(path).pathname === '/team/api/sync')).toBe(true)
    const before = requests.length
    const title = '增量跨窗口同步 ' + Date.now()
    const created = await page.request.post(host + '/team/api/changes', {
      data: { kind: 'create', project: 1, fields: { title } },
    })
    expect(created.ok()).toBe(true)
    await expect(page.getByRole('button', { name: title })).toBeVisible()
    await expect(peer.getByRole('button', { name: title })).toBeVisible({ timeout: 12000 })
    expect(requests.length - before).toBeGreaterThanOrEqual(2)
    expect(requests.slice(before).every((path) => new URL(path).searchParams.has('cursor'))).toBe(true)
  } finally {
    await peer.close()
  }
})
