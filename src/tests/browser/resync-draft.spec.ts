import { expect, test } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

test('a same-scope paged resync keeps the issue draft open and swaps rows only on completion', async ({ page }) => {
  const now = Date.now()
  const issue = {
    id: 1, project: 1, title: '旧列表条目', owner: 1, reporter: 1, description: '',
    state: 0, priority: 2, module: 0, version: 0, environment: 0, tags: [], followers: [],
    created: now, updated: now, history: [], rev: 1,
  }
  const data: Workspace = {
    actor: 1, seen: {}, issues: [issue], projects: [{ id: 1, name: '客户端' }],
    members: [{ id: 1, name: '小林', role: '开发工程师', projects: [1] }],
  }
  const gate = Promise.withResolvers<void>()
  let restart = false
  await page.route('**/team/api/**', async (route) => {
    const url = new URL(route.request().url())
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin,
      'Access-Control-Allow-Credentials': 'true',
    }
    const reply = (json: object) => route.fulfill({ headers, json })
    if (url.pathname.endsWith('/auth/status')) return reply({ member: data.actor })
    if (url.pathname.endsWith('/events')) return route.fulfill({ status: 204, headers })
    if (!url.pathname.endsWith('/sync')) return route.abort()
    const cursor = url.searchParams.get('cursor')
    if (!cursor) return reply({ type: 'reset', cursor: 'initial', ...data })
    if (cursor === 'initial' && restart) {
      return reply({
        type: 'reset', cursor: 'paging', more: true, ...data,
        issues: [{ ...issue, id: 2, title: '新增条目' }],
      })
    }
    if (cursor === 'paging') {
      await gate.promise
      return reply({ type: 'page', cursor: 'done', issues: [{ ...issue, rev: 2, title: '更新后的条目' }] })
    }
    return reply({ type: 'delta', cursor })
  })

  await page.goto('/')
  await page.getByRole('button', { name: '新建缺陷', exact: true }).click()
  const title = page.getByPlaceholder('简要描述遇到的问题')
  await title.fill('未提交的草稿')
  const rows = page.locator('tbody .col-title button')
  try {
    const paging = page.waitForRequest('**/team/api/sync?cursor=paging')
    restart = true
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await paging
    await expect(rows).toHaveText(['旧列表条目'])
    await expect(title).toHaveValue('未提交的草稿')
    await title.fill('同步时继续编辑')
  } finally {
    gate.resolve()
  }
  await expect(rows).toHaveCount(2)
  await expect(rows).toContainText(['新增条目', '更新后的条目'])
  await expect(title).toHaveValue('同步时继续编辑')
})
