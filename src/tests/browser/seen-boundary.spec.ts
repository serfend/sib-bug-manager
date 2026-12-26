import { expect, test } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

test('mark all read stops at the latest visible event across projects, even during sync', async ({ page }) => {
  const start = Date.now() - 60_000
  const latest = start + 2000
  const incoming = start + 4000
  const issue = {
    owner: 1, reporter: 1, description: '', state: 0, priority: 2, module: 0, version: 0,
    environment: 0, tags: [], followers: [], created: start, rev: 1,
  }
  const data: Workspace = {
    actor: 1,
    seen: { 1: start },
    projects: [{ id: 1, name: '客户端' }, { id: 2, name: '数据平台' }],
    members: [
      { id: 1, name: '吴丽', role: '项目管理员' },
      { id: 2, name: '林航', role: '开发工程师', projects: [1, 2] },
    ],
    issues: [
      {
        ...issue, id: 2, project: 1, title: '当前项目', updated: start + 3000,
        history: [
          { user: 2, time: start + 1000, text: '请核对' },
          { user: 1, time: start + 3000, text: '自己的回复不进消息中心' },
        ],
      },
      {
        ...issue, id: 1, project: 2, title: '跨项目', updated: latest,
        history: [{ user: 2, time: latest, text: '请回归' }],
      },
    ],
  }
  const gate = Promise.withResolvers<void>()
  const writes: number[] = []
  await page.route('**/team/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
    const reply = (json: object, status = 200) => route.fulfill({ status, headers, json })
    if (request.method() === 'OPTIONS' || path.endsWith('/events')) return route.fulfill({ status: 204, headers })
    if (path.endsWith('/auth/status')) return reply({ member: data.actor })
    if (path.endsWith('/sync')) return reply({ type: 'reset', cursor: 'inbox', ...data })
    if (path.endsWith('/changes')) {
      const { kind, through } = request.postDataJSON()
      expect(kind).toBe('seen')
      writes.push(through)
      if (writes.length === 1) await gate.promise
      else if (writes.length === 2) return reply({ message: '标记失败' }, 503)
      data.seen[data.actor] = through
      return reply({ result: 0 })
    }
    return route.abort()
  })

  await page.goto('/')
  await page.getByRole('button', { name: '消息中心' }).click()
  const inbox = page.getByRole('dialog')
  const mark = inbox.getByRole('button', { name: '全部已读' })
  const mentions = inbox.getByRole('button', { name: '提及我' })
  const rows = inbox.locator('.message')
  const unread = rows.getByRole('img', { name: '未读' })
  const text = '@吴丽 等待期间的新消息'
  await inbox.getByRole('button', { name: '未读 2 条' }).click()
  try {
    await mark.click()
    await expect.poll(() => writes).toEqual([latest])
    data.issues[0].history.push({ user: 2, time: incoming, text })
    data.issues[0].updated = incoming
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(rows).toHaveCount(3)
    await mentions.click()
    await expect(rows).toContainText(text)
    await expect(inbox.getByRole('button', { name: '标记中…' })).toBeDisabled()
  } finally {
    gate.resolve()
  }
  await expect(mark).toBeEnabled()
  await expect(unread).toBeVisible()
  await inbox.getByRole('button', { name: '未读 1 条' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('等待期间的新消息')
  await expect(page.locator('.bell i')).toBeVisible()
  await mark.click()
  await expect(page.locator('.toast')).toHaveText('标记失败')
  await expect(rows).toHaveCount(1)
  await expect(mark).toBeEnabled()
  await mark.click()
  await expect(inbox.getByRole('status')).toHaveText('暂无未读消息')
  await expect(page.locator('.bell i')).toHaveCount(0)
  await mentions.click()
  await expect(rows).toContainText(text)
  await expect(unread).toHaveCount(0)
  expect(writes).toEqual([latest, incoming, incoming])
})
