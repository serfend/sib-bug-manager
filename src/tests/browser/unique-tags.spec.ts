import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'
import { api, createIssue, login } from './account'

test('legacy tags appear once in detail and export without being rewritten by a title edit', async ({ page }) => {
  await login(page)
  const tags = [2, 0, 2]
  const id = await createIssue(page, '历史标签', { tags })
  await page.goto('/#' + id)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(page.locator('.drawer .tags > span')).toHaveText(['后端', '线上问题'])
  await button('编辑缺陷').click()
  await expect(button('保存修改')).toBeDisabled()
  await page.getByPlaceholder('简要描述遇到的问题').fill('新的标题')
  await button('保存修改').click()
  await expect(page.locator('.issue-title')).toHaveText('新的标题')
  const snapshot: Workspace = await (await page.request.get(api + 'workspace')).json()
  expect(snapshot.issues.find((issue) => issue.id === id)?.tags).toEqual(tags)
  await button('关闭').click()
  await page.getByLabel('搜索缺陷').fill('#' + id)
  const downloaded = page.waitForEvent('download')
  await button('导出').click()
  const csv = await readFile(await (await downloaded).path(), 'utf8')
  expect(csv.trim().endsWith('"后端、线上问题"')).toBeTruthy()
})
