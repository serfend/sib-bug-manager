import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'
import { api, createIssue, login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.getByPlaceholder('简要描述遇到的问题')
const backdrop = (page: Page) => page.locator('.backdrop').click({ position: { x: 4, y: 4 } })
const attach = (page: Page) =>
  page.getByLabel('选择附件').setInputFiles({
    name: '草稿.log',
    mimeType: 'text/plain',
    buffer: Buffer.from('draft'),
  })
const guarded = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))

function confirmations(page: Page) {
  const messages: string[] = []
  let discard = false
  page.on('dialog', async (dialog) => {
    messages.push(dialog.message())
    if (discard) await dialog.accept()
    else await dialog.dismiss()
  })
  return { messages, accept: () => (discard = true) }
}

async function delayChanges(page: Page) {
  const gate = Promise.withResolvers<void>()
  const requests: string[] = []
  await page.route('**/api/changes', async (route) => {
    requests.push(route.request().postDataJSON().kind)
    await gate.promise
    await route.continue()
  })
  return { requests, release: gate.resolve }
}

test.beforeEach(async ({ page }) => {
  await login(page)
})

test('revoking access cannot redirect a new draft into the fallback project', async ({ page, browser }) => {
  const editor = await browser.newPage()
  const id = await login(editor, 'chen')
  const workspace: Workspace = await (await page.request.get(api + 'workspace')).json()
  const member = workspace.members.find((item) => item.id === id)!
  async function grant(projects: number[]) {
    const response = await page.request.post(api + 'admin/member', {
      data: { id, projects, role: member.role },
    })
    expect(response.ok()).toBeTruthy()
  }
  try {
    await grant([1, 2])
    await editor.goto('/')
    await button(editor, '切换项目').click()
    await editor.locator('.menu-item').filter({ hasText: '数据中心' }).click()
    await expect(editor.locator('.crumbs')).toContainText('数据中心')
    await button(editor, '新建缺陷').click()
    await title(editor).fill('仅限数据中心的草稿')
    await grant([1])
    await expect(editor.locator('.crumbs')).toContainText('客户端')
    await expect(editor.getByRole('alert')).toContainText('项目权限已变更')
    await expect(editor.getByLabel('缺陷标题')).toHaveValue('仅限数据中心的草稿')
    await expect(button(editor, '创建缺陷')).toHaveCount(0)
  } finally {
    await editor.close()
    await grant(member.projects!)
  }
})

test('desktop activation respects a draft and opens the target only after confirmation', async ({ page }) => {
  const id = await createIssue(page, '桌面通知跳转')
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sibDesktop', {
      value: {
        notify: async () => true,
        onActivate: (activate: (target: { issue: number }) => void) => {
          const onClick = (event: Event) => activate({ issue: (event as CustomEvent).detail })
          window.addEventListener('test-activate', onClick)
          return () => window.removeEventListener('test-activate', onClick)
        },
      },
    })
  })
  await page.goto('/')
  const activate = () => page.evaluate((detail) => window.dispatchEvent(new CustomEvent('test-activate', { detail })), id)
  const prompts = confirmations(page)
  await button(page, '新建缺陷').click()
  await title(page).fill('暂不离开')
  await activate()
  await expect(title(page)).toHaveValue('暂不离开')
  prompts.accept()
  await activate()
  await expect(page.locator('.issue-title')).toHaveText('桌面通知跳转')
  expect(prompts.messages).toEqual(Array(2).fill('确定放弃未保存的修改吗？'))
})

test('only real changes prompt on cancel, close, Escape and backdrop', async ({ page }) => {
  await page.goto('/')
  const prompts = confirmations(page)
  await button(page, '新建缺陷').click()
  await expect(title(page)).toBeVisible()
  expect(await guarded(page)).toBe(false)
  await attach(page)
  await button(page, '取消').click()
  await expect(button(page, '移除 草稿.log')).toBeVisible()
  expect(prompts.messages.pop()).toContain('未上传的附件')
  await button(page, '移除 草稿.log').click()
  await title(page).fill('暂存标题')
  expect(await guarded(page)).toBe(true)
  await button(page, '关闭').click()
  await page.keyboard.press('Escape')
  await backdrop(page)
  await button(page, '取消').click()
  await expect(title(page)).toHaveValue('暂存标题')
  expect(prompts.messages).toEqual(Array(4).fill('确定放弃未保存的修改吗？'))
  await title(page).clear()
  await button(page, '取消').click()
  await expect(title(page)).toBeHidden()
  expect(prompts.messages).toHaveLength(4)
  await button(page, '新建缺陷').click()
  await page.getByRole('group', { name: '标签', exact: true }).locator('button[aria-pressed=false]').first().click()
  prompts.accept()
  await page.keyboard.press('Escape')
  await expect(title(page)).toBeHidden()
  expect(prompts.messages).toHaveLength(5)
  expect(await guarded(page)).toBe(false)
})

test('editing compares against the merged revision and keeps the underlying comment', async ({ page }) => {
  const id = await createIssue(page, '合并前的标题', { tags: [0, 1] })
  await page.goto('/#' + id)
  const prompts = confirmations(page)
  const comment = page.getByPlaceholder('添加评论…')
  await comment.fill('编辑前的评论')
  await button(page, '编辑缺陷').click()
  await title(page).fill('我的新标题')
  await button(page, '取消').click()
  await expect(title(page)).toHaveValue('我的新标题')
  expect(prompts.messages).toEqual(['确定放弃未保存的修改吗？'])
  const response = await page.request.post(api + 'changes', {
    data: { kind: 'edit', project: 1, targets: [{ id, rev: 1 }], fields: { title: '合并后的标题' } },
  })
  expect(response.ok()).toBeTruthy()
  await page.locator('.warning label').filter({ hasText: '最新版本' }).click()
  await button(page, '合并到草稿').click()
  await expect(title(page)).toHaveValue('合并后的标题')
  const tag = page.getByRole('group', { name: '标签', exact: true }).locator('button[aria-pressed]').first()
  await tag.click()
  await tag.click()
  expect(await guarded(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(comment).toHaveValue('编辑前的评论')
  expect(prompts.messages).toHaveLength(1)
  await backdrop(page)
  expect(prompts.messages.at(-1)).toContain('未发送的评论')
  await expect(comment).toHaveValue('编辑前的评论')
  prompts.accept()
  await button(page, '关闭').click()
  await expect(comment).toBeHidden()
})

test('a failed edit remains editable and a successful retry closes without prompting', async ({ page }) => {
  const id = await createIssue(page, '保存失败后重试')
  await page.goto('/#' + id)
  const prompts = confirmations(page)
  await button(page, '编辑缺陷').click()
  const description = page.locator('.dialog textarea')
  await description.fill('保留这段复现步骤')
  await page.route(
    '**/api/changes',
    (route) => route.fulfill({ status: 503, json: { message: '保存暂不可用' } }),
    { times: 1 },
  )
  await button(page, '保存修改').click()
  await expect(description).toBeEditable()
  await expect(description).toHaveValue('保留这段复现步骤')
  expect(await guarded(page)).toBe(true)
  await description.fill('补充后的复现步骤')
  await button(page, '保存修改').click()
  await expect(page.locator('.drawer .description')).toHaveText('补充后的复现步骤')
  expect(await guarded(page)).toBe(false)
  await button(page, '关闭').click()
  await expect(page.locator('.drawer')).toBeHidden()
  expect(prompts.messages).toEqual([])
})

test('saving locks the editor, and failed uploads stay guarded until retried', async ({ page }) => {
  await page.goto('/')
  const prompts = confirmations(page)
  await button(page, '新建缺陷').click()
  await title(page).fill('附件重试保护')
  await attach(page)
  let uploads = 0
  await page.route('**/api/issues/*/attachments', (route) => {
    if (route.request().method() === 'POST' && ++uploads % 2 === 1)
      return route.fulfill({ status: 503, json: { message: '稍后再试' } })
    return route.continue()
  })
  const changes = await delayChanges(page)
  try {
    await button(page, '创建缺陷').click()
    await expect.poll(() => changes.requests.length).toBe(1)
    await expect(title(page)).toBeDisabled()
    await expect(page.locator('.dialog textarea')).toBeDisabled()
    await expect(page.locator('.form-grid button').first()).toBeDisabled()
    await expect(button(page, '取消')).toBeDisabled()
    await expect(button(page, '创建缺陷')).toBeDisabled()
    await button(page, '关闭').click()
    await page.keyboard.press('Escape')
    await backdrop(page)
    await expect(title(page)).toHaveValue('附件重试保护')
    expect(prompts.messages).toEqual([])
  } finally {
    changes.release()
  }
  await button(page, '查看缺陷').click()
  await expect(button(page, '移除 草稿.log')).toBeVisible()
  expect(prompts.messages).toEqual(['确定放弃未上传的附件吗？'])
  await button(page, '重试上传').click()
  await expect(page.locator('.issue-title')).toHaveText('附件重试保护')
  await expect(button(page, '下载 草稿.log')).toBeVisible()
  expect(changes.requests).toEqual(['create'])
  expect(await guarded(page)).toBe(false)
  await attach(page)
  await expect(button(page, '重试上传')).toBeEnabled()
  await page.keyboard.press('Escape')
  await button(page, '编辑缺陷').click()
  await expect(title(page)).toHaveValue('附件重试保护')
  expect(await guarded(page)).toBe(true)
  await button(page, '取消').click()
  await expect(button(page, '移除 草稿.log')).toBeVisible()
  expect(prompts.messages).toEqual(Array(2).fill('确定放弃未上传的附件吗？'))
  await button(page, '移除 草稿.log').click()
  await button(page, '关闭').click()
  await expect(page.locator('.drawer')).toBeHidden()
})

test('a delayed send cannot clear a newer comment or send twice', async ({ page }) => {
  const id = await createIssue(page, '评论续写保护')
  await page.goto('/#' + id)
  const prompts = confirmations(page)
  const comment = page.getByPlaceholder('添加评论…')
  await comment.fill('第一条评论')
  const changes = await delayChanges(page)
  try {
    await comment.press('Control+Enter')
    await expect.poll(() => changes.requests.length).toBe(1)
    await comment.fill('下一条评论')
    await comment.press('Control+Enter')
    await expect(button(page, '发送评论')).toBeDisabled()
    await button(page, '关闭').click()
    await expect(comment).toHaveValue('下一条评论')
  } finally {
    changes.release()
  }
  await expect(page.locator('.activity').first()).toContainText('第一条评论')
  await expect(button(page, '发送评论')).toBeEnabled()
  await expect(comment).toHaveValue('下一条评论')
  expect(changes.requests).toEqual(['comment'])
  expect(prompts.messages).toEqual([])
  await page.evaluate(() => (location.hash = ''))
  await expect(page).toHaveURL('/#' + id)
  await expect(comment).toHaveValue('下一条评论')
  expect(prompts.messages).toEqual(['确定放弃未发送的评论吗？'])
  await button(page, '发送评论').click()
  await expect(comment).toHaveValue('')
  expect(await guarded(page)).toBe(false)
  await page.keyboard.press('Escape')
  await expect(comment).toBeHidden()
  expect(prompts.messages).toHaveLength(1)
})
