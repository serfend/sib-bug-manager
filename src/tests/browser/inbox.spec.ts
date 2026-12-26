import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

function workspace(): Workspace {
  const seen = Date.now() - 60_000
  const issue = {
    owner: 1,
    reporter: 1,
    description: '',
    state: 0,
    priority: 2,
    module: 0,
    version: 0,
    environment: 0,
    tags: [],
    followers: [],
    created: seen,
    updated: seen,
    rev: 1,
  }
  return {
    actor: 1,
    seen: { 1: seen },
    projects: [
      { id: 1, name: '客户端' },
      { id: 2, name: '数据平台' },
    ],
    members: [
      { id: 1, name: '吴丽', role: '项目管理员' },
      { id: 2, name: '林航', role: '开发工程师', projects: [2] },
    ],
    issues: [
      {
        ...issue,
        id: 42,
        project: 2,
        title: '跨项目回归',
        updated: seen + 1000,
        history: [{ user: 2, time: seen + 1000, text: '请确认 ' + 'long-comment'.repeat(30) }],
      },
      {
        ...issue,
        id: 41,
        project: 1,
        title: '已读边界',
        history: [{ user: 3, time: seen, action: '更新了优先级' }],
      },
    ],
  }
}

// Keep the account-wide read cursor and the projects local to this page.
async function openInbox(page: Page, data: Workspace) {
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'inbox', ...data } })
    if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    return route.abort()
  })
  await page.goto('/')
  await page.getByRole('button', { name: '消息中心' }).click()
  return page.getByRole('dialog')
}

async function expectFits(inbox: Locator) {
  await inbox.page().evaluate(() => document.fonts.ready)
  await expect
    .poll(() => inbox.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBe(0)
}

test('inbox resolves senders across projects, filters unread messages and opens the right issue', async ({
  page,
}) => {
  const inbox = await openInbox(page, workspace())
  const rows = inbox.locator('.message')
  await expect(page.locator('.crumbs')).toContainText('客户端')
  await expect(inbox.getByRole('button', { name: '全部', exact: true, pressed: true })).toBeVisible()
  await expect(rows).toHaveCount(2)
  await expect(rows.first().locator('strong')).toHaveText('林航')
  await expect(rows.first().locator('.avatar')).toHaveText('林')
  await expect(rows.first()).toContainText('数据平台')
  await expect(rows.first()).toContainText('SIB-42 · 跨项目回归')
  await expect(rows.last()).toContainText('团队成员')
  await expect(rows.last()).toContainText('客户端')
  await expect(inbox.getByRole('img', { name: '未读' })).toHaveCount(1)
  await inbox.getByRole('button', { name: '提及我' }).click()
  await expect(inbox.getByRole('status')).toHaveText('暂无提及我的评论')
  await expect(inbox.getByRole('button', { name: '全部已读' })).toBeEnabled()
  await inbox.getByRole('button', { name: '未读 1 条' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('请确认')
  await page.setViewportSize({ width: 320, height: 812 })
  await expectFits(inbox)
  await rows.click()
  await expect(page).toHaveURL(/#42$/)
  await expect(page.locator('.crumbs')).toContainText('数据平台')
  await expect(page.locator('.issue-title')).toHaveText('跨项目回归')
  await expect(page.locator('.bell i')).toBeVisible()
})

test('mentions include read comments across projects and keep the global read boundary at 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 812 })
  const data = workspace()
  const [remote, local] = data.issues
  remote.owner = 2
  remote.reporter = 2
  remote.history[0].text = '请@吴丽 确认'
  local.updated = remote.updated + 3
  local.history = [
    { user: 3, time: local.created, text: '（@吴丽）已处理' },
    { user: 1, time: remote.updated + 1, text: '@吴丽 自己的评论' },
    { user: 3, time: remote.updated + 2, text: '@吴丽丽 请复核' },
    { user: 3, time: local.updated, action: '更新了优先级' },
  ]
  const inbox = await openInbox(page, data)
  await page.route('**/team/api/changes', (route) => {
    data.seen[data.actor] = route.request().postDataJSON().through
    return route.fulfill({ json: { result: 0 } })
  })
  const filters = inbox.getByRole('group', { name: '消息筛选' })
  await filters.getByRole('button', { name: '提及我', pressed: false }).press('Enter')
  await expect(filters.getByRole('button', { pressed: true })).toHaveText('提及我')
  await expect(filters.getByRole('button', { name: '未读 3 条' })).toBeVisible()
  const rows = inbox.locator('.message')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('请@吴丽 确认')
  await expect(rows.first().getByRole('img', { name: '未读' })).toBeVisible()
  await expect(rows.last()).toContainText('（@吴丽）已处理')
  await expect(rows.last().getByRole('img', { name: '未读' })).toHaveCount(0)
  await expectFits(inbox)

  await inbox.getByRole('button', { name: '全部已读' }).click()
  await expect(filters.getByRole('button', { name: '未读 0 条' })).toBeVisible()
  expect(data.seen[data.actor]).toBe(local.updated)
  await expect(filters.getByRole('button', { pressed: true })).toHaveText('提及我')
  await expect(rows).toHaveCount(2)
  await expect(inbox.getByRole('img', { name: '未读' })).toHaveCount(0)
  await rows.first().click()
  await expect(page).toHaveURL(/#42$/)
  await expect(page.locator('.crumbs')).toContainText('数据平台')
  await expect(page.locator('.issue-title')).toHaveText('跨项目回归')
})

test('mark all read blocks duplicate submissions, allows retry and follows the synced cursor', async ({
  page,
}) => {
  const data = workspace()
  const inbox = await openInbox(page, data)
  const pending = Promise.withResolvers<void>()
  const writes: string[] = []
  await page.route('**/team/api/changes', async (route) => {
    writes.push(route.request().postDataJSON().kind)
    if (writes.length === 1) {
      await pending.promise
      return route.fulfill({ status: 503, json: { message: '标记失败' } })
    }
    data.seen[data.actor] = Date.now()
    return route.fulfill({ json: { result: 0 } })
  })
  await inbox.getByRole('button', { name: '未读 1 条' }).click()
  const mark = inbox.getByRole('button', { name: '全部已读' })
  await mark.dblclick()
  await expect(inbox.getByRole('button', { name: '标记中…' })).toBeDisabled()
  await expect.poll(() => writes).toEqual(['seen'])
  pending.resolve()
  await expect(page.locator('.toast')).toHaveText('标记失败')
  await expect(inbox.locator('.message')).toHaveCount(1)
  await expect(mark).toBeEnabled()
  await mark.click()
  await expect(inbox.getByRole('status')).toHaveText('暂无未读消息')
  await expect(inbox.getByRole('button', { name: '未读 0 条', pressed: true })).toBeVisible()
  await expect(mark).toBeDisabled()
  await expect(page.locator('.bell i')).toHaveCount(0)
  await inbox.getByRole('button', { name: '全部', exact: true }).click()
  await expect(inbox.locator('.message')).toHaveCount(2)
  await expect(inbox.getByRole('img', { name: '未读' })).toHaveCount(0)
  expect(writes).toEqual(['seen', 'seen'])
})

test('an empty inbox keeps desktop settings accessible on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sibDesktop', {
      value: { onActivate: () => () => {}, notify: async () => true },
    })
  })
  const inbox = await openInbox(page, { ...workspace(), issues: [] })
  await expect(inbox.getByRole('status')).toHaveText('暂无消息')
  await expect(inbox.getByRole('button', { name: '全部已读' })).toBeDisabled()
  await inbox.getByLabel('桌面通知范围').selectOption('off')
  await inbox.getByRole('button', { name: '未读 0 条' }).click()
  await expect(inbox.getByLabel('显示通知内容')).toBeDisabled()
  await expect(inbox.getByRole('status')).toHaveText('暂无未读消息')
  await expectFits(inbox)
})
