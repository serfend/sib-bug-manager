import { expect, test, type Page } from '@playwright/test'
import type { Change, IssueFields, Workspace } from '../../shared/workspace-types'
import { api, createIssue, login } from './account'
import { archiveInput } from '../fixtures/verification-plan.mjs'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.getByPlaceholder('简要描述遇到的问题')

function changes(page: Page) {
  const writes: Change[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === api + 'changes') writes.push(request.postDataJSON())
  })
  return writes
}

async function edit(page: Page, project: number, id: number, rev: number, fields: IssueFields) {
  const response = await page.request.post(api + 'changes', {
    data: { kind: 'edit', project, targets: [{ id, rev }], fields },
  })
  expect(response.ok()).toBeTruthy()
}

test('editing a closed issue preserves a former owner until explicitly reassigned', async ({ page }) => {
  const actor = await login(page)
  const project = 2
  const workspace: Workspace = await (await page.request.get(api + 'workspace')).json()
  const member = workspace.members.find((m) => m.name === '陈良')!
  async function grant(projects: number[]) {
    const response = await page.request.post(api + 'admin/member', {
      data: { id: member.id, role: member.role, projects },
    })
    expect(response.ok()).toBeTruthy()
  }
  const id = await createIssue(page, '历史负责人', {}, project)
  await edit(page, project, id, 1, { state: 1 })
  await edit(page, project, id, 2, { state: 2 })
  expect((await page.request.post(api + 'changes', { data: archiveInput(id, 3) })).ok()).toBeTruthy()
  try {
    await grant([...member.projects!, project])
    await edit(page, project, id, 4, { state: 3, owner: member.id })
  } finally {
    await grant(member.projects!)
  }

  const writes = changes(page)
  await page.goto('/#' + id)
  const owner = page.locator('.properties button[aria-label=负责人]')
  await expect(owner).toContainText('前成员 #' + member.id)
  await button(page, '编辑缺陷').click()
  await title(page).fill('  补充历史标题  ')
  await button(page, '保存修改').click()
  await expect(page.locator('.issue-title')).toHaveText('补充历史标题')
  await expect(owner).toContainText('前成员 #' + member.id)
  await expect(page.locator('.flow')).toContainText('已关闭')
  await button(page, '编辑缺陷').click()
  await page.locator('.form-grid button[aria-label=负责人]').click()
  await page.locator('.menu-item').filter({ hasText: '吴丽' }).click()
  await button(page, '确定').click()
  await button(page, '保存修改').click()
  await expect(owner).toContainText('吴丽')
  expect(writes).toEqual([
    { kind: 'edit', actor, project, targets: [{ id, rev: 5 }], fields: { title: '补充历史标题' } },
    { kind: 'edit', actor, project, targets: [{ id, rev: 6 }], fields: { owner: actor } },
  ])
})

test('only changes relative to the merged revision enable save and enter the patch', async ({ page }) => {
  const actor = await login(page)
  const id = await createIssue(page, '原始标题', { description: '待清空', tags: [0, 1] })
  const writes = changes(page)
  await page.goto('/#' + id)
  await button(page, '编辑缺陷').click()
  const save = button(page, '保存修改')
  await expect(save).toBeDisabled()
  await title(page).fill(' 原始标题 ')
  const tag = page.getByRole('group', { name: '标签', exact: true }).locator('button[aria-pressed]').first()
  await tag.click()
  await expect(save).toBeEnabled()
  await tag.click()
  await expect(save).toBeDisabled()
  await title(page).fill('本地标题')
  await edit(page, 1, id, 1, { title: '远端标题', priority: 0 })
  await page.locator('.warning label').filter({ hasText: '最新版本' }).click()
  await expect(save).toBeDisabled()
  await button(page, '合并到草稿').click()
  await expect(title(page)).toHaveValue('远端标题')
  await expect(save).toBeDisabled()
  expect(writes).toEqual([])
  await page.locator('.dialog textarea').clear()
  await save.click()
  await expect(page.locator('.drawer .description')).toHaveText('暂无描述')
  expect(writes).toEqual([
    { kind: 'edit', actor, project: 1, targets: [{ id, rev: 2 }], fields: { description: '' } },
  ])
})

test('removing a staged attachment still allows a full create', async ({ page }) => {
  const actor = await login(page)
  const writes = changes(page)
  await page.goto('/')
  await button(page, '新建缺陷').click()
  await title(page).fill('  移除附件后新建  ')
  await page.getByLabel('选择附件').setInputFiles({
    name: '草稿.log',
    mimeType: 'text/plain',
    buffer: Buffer.from('draft'),
  })
  await button(page, '移除 草稿.log').click()
  await expect(page.locator('.evidence-row')).toHaveCount(0)
  await button(page, '创建缺陷').click()
  await expect(page.locator('.issue-title')).toHaveText('移除附件后新建')
  expect(writes).toEqual([{
    kind: 'create', actor, project: 1,
    fields: {
      title: '移除附件后新建', description: '', owner: 0, priority: 2,
      module: 0, version: 0, environment: 1, tags: [],
    },
  }])
})
