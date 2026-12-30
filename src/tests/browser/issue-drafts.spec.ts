import { expect, test, type Page } from '@playwright/test'
import { api, login } from './account'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.getByLabel('缺陷标题', { exact: true })
const guarded = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))

async function save(page: Page) {
  await button(page, '保存草稿').click()
  await expect(button(page, '保存草稿')).toHaveText('已保存')
  expect(await guarded(page)).toBe(false)
}

test('an unfinished draft survives reload with both attachment kinds and is retired only after creation', async ({ page }) => {
  await login(page)
  await page.goto('/')
  await button(page, '新建缺陷').click()
  const description = page.getByLabel('缺陷描述', { exact: true })
  await description.fill('先记录实际结果')
  await page.getByLabel('选择附件', { exact: true }).setInputFiles({
    name: '离线.log', mimeType: 'text/plain', buffer: Buffer.from('draft bytes'),
  })
  await page.getByLabel('选择电流输出图', { exact: true }).setInputFiles({
    name: '曲线.png', mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEklEQVR4nGL5//8/AxiwMMAAAAAA///dzzkqAAAABklEQVQDADZWAwbJXWjnAAAAAElFTkSuQmCC',
      'base64',
    ),
  })
  await expect(button(page, '创建缺陷')).toBeDisabled()
  await save(page)
  await page.reload()
  await button(page, '新建缺陷').click()
  await expect(description).toHaveValue('')
  await button(page, '恢复草稿').click()
  await expect(description).toHaveValue('先记录实际结果')
  await expect(page.getByRole('group', { name: '电流输出图：曲线.png' })).toBeVisible()
  await expect(button(page, '移除 离线.log')).toBeVisible()
  expect(await guarded(page)).toBe(false)
  await title(page).fill('草稿恢复后的附件')
  expect(await guarded(page)).toBe(true)
  await save(page)
  await page.route('**/api/changes', (route) =>
    route.fulfill({ status: 503, json: { message: '暂时无法创建' } }), { times: 1 })
  await button(page, '创建缺陷').click()
  await expect(title(page)).toBeEditable()
  await button(page, '取消').click()
  await button(page, '新建缺陷').click()
  await button(page, '恢复草稿').click()
  await expect(title(page)).toHaveValue('草稿恢复后的附件')
  await button(page, '创建缺陷').click()
  await expect(button(page, '下载 离线.log')).toBeVisible()
  await expect(page.getByRole('group', { name: '电流输出图：曲线.png' })).toBeVisible()
  await button(page, '关闭').click()
  await button(page, '新建缺陷').click()
  await title(page).fill('验证清理')
  await expect(button(page, '保存草稿')).toBeEnabled()
  await expect(button(page, '恢复草稿')).toHaveCount(0)
})

test('restoring requires consent to discard edits and deleting a draft keeps its form guarded', async ({ page }) => {
  await login(page)
  await page.goto('/')
  await button(page, '新建缺陷').click()
  await title(page).fill('旧稿')
  await save(page)
  await title(page).fill('继续修改')
  page.once('dialog', (dialog) => dialog.dismiss())
  await button(page, '恢复草稿').click()
  await expect(title(page)).toHaveValue('继续修改')
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, '恢复草稿').click()
  await expect(title(page)).toHaveValue('旧稿')
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, '删除草稿').click()
  await expect(button(page, '删除草稿')).toHaveCount(0)
  await expect(title(page)).toHaveValue('旧稿')
  expect(await guarded(page)).toBe(true)
})

test('blocked browser storage does not clear the form or suppress the exit guard', async ({ page }) => {
  await login(page)
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', {
    get() { throw new DOMException('blocked', 'SecurityError') },
  }))
  await page.goto('/')
  await button(page, '新建缺陷').click()
  await title(page).fill('尚未保存')
  await button(page, '保存草稿').click()
  await expect(page.getByRole('region', { name: '本机草稿' })).toContainText('草稿保存失败')
  await expect(title(page)).toHaveValue('尚未保存')
  await expect(button(page, '创建缺陷')).toBeEnabled()
  expect(await guarded(page)).toBe(true)
})

test('restored drafts flag a retired model and a former owner without losing the other fields', async ({ page }) => {
  await login(page)
  const workspace: Workspace = await (await page.request.get(api + 'workspace')).json()
  const project = workspace.projects.find((p) => p.id === 1)!
  const peer = workspace.members.find((m) => m.name === '陈良')!
  project.productModels = ['SIB-retired']
  await page.route('**/team/api/events**', (route) => route.fulfill({ status: 204 }))
  await page.route('**/team/api/sync**', (route) =>
    route.fulfill({ json: { type: 'reset', cursor: 'draft-test', ...workspace } }))
  await page.goto('/#project=1')
  await button(page, '新建缺陷').click()
  await title(page).fill('跨版本恢复')
  const owner = page.locator('.form-grid').getByRole('button', { name: '负责人', exact: true })
  await owner.click()
  await page.getByRole('dialog', { name: '负责人' }).getByText(peer.name, { exact: true }).click()
  await button(page, '确定').click()
  await button(page, '选择已有产品型号').click()
  await button(page, 'SIB-retired').click()
  await save(page)
  project.productModels = []
  peer.projects = []
  await page.reload()
  await button(page, '新建缺陷').click()
  await button(page, '恢复草稿').click()
  await expect(title(page)).toHaveValue('跨版本恢复')
  await expect(page.locator('.owner-error')).toBeVisible()
  await expect(page.locator('.model-error')).toBeVisible()
  await expect(button(page, '创建缺陷')).toBeDisabled()
  await owner.click()
  await page.getByRole('dialog', { name: '负责人' }).getByText('未分配', { exact: true }).click()
  await button(page, '确定').click()
  await expect(button(page, '创建缺陷')).toBeDisabled()
  await button(page, '选择已有产品型号').click()
  await button(page, '清空产品型号').click()
  await expect(button(page, '创建缺陷')).toBeEnabled()
})
