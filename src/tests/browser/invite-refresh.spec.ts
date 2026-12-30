import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function openWorkspace(page: Page, role = '项目管理员') {
  const workspace: Workspace = {
    actor: 7,
    members: [{ id: 7, name: '吴丽', role, projects: [1, 2] }],
    projects: [{ id: 1, name: '客户端' }, { id: 2, name: '数据中心' }],
    issues: [],
    seen: {},
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: workspace.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync'))
      return route.fulfill({ json: { type: 'reset', cursor: 'invites', ...workspace } })
    return route.abort()
  })
  await page.goto('/')
}

test('manual refresh replaces both scopes and keeps matching links only until the dialog closes', async ({ page }) => {
  await openWorkspace(page)
  const expires = Date.now() + 86_400_000
  const project = { id: 11, project: 1, role: '观察员', expires }
  const workspace = { id: 12, project: null, role: '观察员', expires }
  const peer = { id: 13, project: null, role: '产品经理', expires }
  let loads = 0
  const snapshots = [
    [],
    [peer, workspace, project, { ...project, id: 14, project: 2 }],
    [workspace],
    [workspace, { ...project, id: 15, role: '测试工程师' }],
    [workspace],
  ]
  await page.route('**/team/api/admin/invites', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: snapshots[loads++] })
    const { id } = route.request().postDataJSON().scope === 'workspace' ? workspace : project
    return route.fulfill({ json: { id, code: 'local-' + id, expires } })
  })
  const refresh = button(page, '刷新邀请列表')
  const generate = button(page, '生成邀请')
  const link = page.getByLabel('邀请链接')
  const rows = page.locator('.invite-row')
  await button(page, '分享').click()
  await button(page, '邀请并授权').click()
  await generate.click()
  await expect(link).toHaveValue(/#invite=local-11$/)
  await button(page, '分享工作区').click()
  await generate.click()
  await expect(link).toHaveValue(/#invite=local-12$/)
  expect(loads).toBe(1)
  await refresh.click()
  await expect(rows).toContainText(['产品经理', '观察员'])
  await expect(link).toHaveValue(/#invite=local-12$/)
  await button(page, '分享项目').click()
  await expect(rows).toHaveCount(1)
  await expect(link).toHaveValue(/#invite=local-11$/)
  await refresh.click()
  await expect(rows).toHaveCount(0)
  await expect(link).toHaveCount(0)
  await expect(page.getByLabel('项目链接')).toHaveCount(0)
  await expect(generate).toBeEnabled()
  await refresh.click()
  await expect(rows).toContainText('测试工程师')
  await button(page, '分享工作区').click()
  await expect(rows).toHaveCount(1)
  await expect(link).toHaveValue(/#invite=local-12$/)
  await button(page, '完成').click()
  await button(page, '分享').click()
  await button(page, '分享工作区').click()
  await expect(page.getByLabel('工作区链接')).toHaveValue(new URL('/team', page.url()).href)
  await button(page, '邀请并授权').click()
  await expect(rows).toContainText('观察员')
  await expect(link).toHaveCount(0)
  await expect(page.getByLabel('工作区链接')).toHaveCount(0)
  expect(loads).toBe(5)
})

test('a different id, role, expiry or scope cannot inherit a generated code', async ({ page }) => {
  await openWorkspace(page)
  const expires = Date.now() + 86_400_000
  const original = { id: 21, role: '开发工程师', project: 1, expires }
  const replacements = [{ id: 22 }, { role: '产品经理' }, { expires: expires + 1 }, { project: null }]
  const snapshots = [[], ...replacements.map((fields) => [{ ...original, ...fields }])]
  await page.route('**/team/api/admin/invites', (route) => {
    if (route.request().method() === 'POST')
      return route.fulfill({ json: { id: original.id, code: 'local', expires } })
    return route.fulfill({ json: snapshots.shift() })
  })
  await button(page, '成员与设置').click()
  await button(page, '项目成员').click()
  await button(page, '邀请成员').click()
  const link = page.getByLabel('邀请链接')
  for (const replacement of replacements) {
    await button(page, '生成邀请').click()
    await expect(link).toHaveValue(/#invite=local$/)
    await button(page, '刷新邀请列表').click()
    await expect(link).toHaveCount(0)
    if ('project' in replacement) {
      await button(page, '分享工作区').click()
      await expect(link).toHaveCount(0)
    }
    await expect(page.locator('.invite-row')).toHaveCount(1)
    await expect(button(page, '生成邀请')).toBeEnabled()
  }
})

test('refresh excludes writes and can retry after failure without losing rows or the link', async ({ page }) => {
  await openWorkspace(page)
  const create = Promise.withResolvers<void>()
  const reload = Promise.withResolvers<void>()
  const revoke = Promise.withResolvers<void>()
  const expires = Date.now() + 86_400_000
  const invite = { id: 32, role: '开发工程师', project: 1, expires }
  let loads = 0
  await page.route('**/team/api/admin/invites', async (route) => {
    if (route.request().method() === 'POST') {
      await create.promise
      return route.fulfill({ json: { id: invite.id, code: 'keep', expires } })
    }
    if (++loads === 1) return route.fulfill({ json: [{ ...invite, id: 31, role: '产品经理' }] })
    if (loads === 2) {
      await reload.promise
      return route.fulfill({ status: 503, json: { message: '列表暂不可用' } })
    }
    return route.fulfill({ json: [invite] })
  })
  await page.route('**/team/api/admin/revoke', async (route) => {
    await revoke.promise
    return route.fulfill({ json: { ok: true } })
  })
  const refresh = button(page, '刷新邀请列表')
  const generate = button(page, '生成邀请')
  const rows = page.locator('.invite-row')
  const link = page.getByLabel('邀请链接')
  try {
    await button(page, '成员与设置').click()
    await button(page, '项目成员').click()
    await button(page, '邀请成员').click()
    await generate.click()
    await expect(refresh).toBeDisabled()
    create.resolve()
    await expect(link).toHaveValue(/#invite=keep$/)
    await refresh.dblclick()
    await expect(page.getByRole('dialog').getByRole('status')).toContainText('正在刷新')
    await expect(refresh).toBeDisabled()
    await expect(button(page, '撤销邀请').first()).toBeDisabled()
    await expect(button(page, '复制链接')).toBeDisabled()
    await button(page, '分享工作区').click()
    await expect(generate).toBeDisabled()
    await button(page, '分享项目').click()
    await expect(link).toHaveValue(/#invite=keep$/)
    reload.resolve()
    await expect(page.getByRole('alert')).toContainText('列表暂不可用')
    await expect(rows).toContainText(['开发工程师', '产品经理'])
    await expect(link).toHaveValue(/#invite=keep$/)
    await expect(button(page, '复制链接')).toBeEnabled()
    await button(page, '重新加载').click()
    await expect(rows).toHaveCount(1)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(link).toHaveValue(/#invite=keep$/)
    await button(page, '撤销邀请').click()
    await expect(refresh).toBeDisabled()
    revoke.resolve()
    await expect(rows).toHaveCount(0)
    await expect(refresh).toBeEnabled()
    expect(loads).toBe(3)
  } finally {
    create.resolve()
    reload.resolve()
    revoke.resolve()
  }
})

test('non-admin sharing offers only direct links and never loads invites', async ({ page }) => {
  await openWorkspace(page, '观察员')
  let loads = 0
  await page.route('**/team/api/admin/invites', (route) => {
    loads++
    return route.fulfill({ json: [] })
  })
  await button(page, '分享').click()
  await expect(page.getByLabel('项目链接')).toHaveValue(new URL('/team#project=1', page.url()).href)
  await expect(button(page, '刷新邀请列表')).toHaveCount(0)
  await button(page, '分享工作区').click()
  await expect(page.getByLabel('工作区链接')).toHaveValue(new URL('/team', page.url()).href)
  await expect(button(page, '刷新邀请列表')).toHaveCount(0)
  await expect(button(page, '生成邀请')).toHaveCount(0)
  expect(loads).toBe(0)
})
