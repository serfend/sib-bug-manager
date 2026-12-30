import { expect, test, type Page } from '@playwright/test'
import { createIssue, login } from './account'

test.beforeEach(async ({ page }) => {
  await login(page)
  const id = await createIssue(page, '评论中提及成员')
  await page.goto('/#' + id)
})

async function mention(page: Page) {
  await page.getByRole('button', { name: '提及成员', exact: true }).click()
  const menu = page.getByRole('dialog', { name: '提及成员', exact: true })
  await menu.getByRole('searchbox', { name: '搜索成员' }).fill('陈')
  await menu.getByRole('button', { name: /陈良/ }).click()
  await expect(menu).toBeHidden()
  await expect(page.getByPlaceholder('添加评论…')).toBeFocused()
}

test('a mention at the caret keeps the suffix and resumes typing after the name', async ({ page }) => {
  const comment = page.getByPlaceholder('添加评论…')
  await comment.fill('请核对')
  await comment.press('Home')
  await comment.press('ArrowRight')
  await mention(page)
  await expect(comment).toHaveValue('请@陈良 核对')
  await page.keyboard.insertText('再次')
  await expect(comment).toHaveValue('请@陈良 再次核对')
})

test('an oversized mention preserves the selection and an exact fit can be sent', async ({ page }) => {
  const comment = page.getByPlaceholder('添加评论…')
  const prefix = 'FYI临时联系人'
  const suffix = '文'.repeat(2000 - prefix.length)
  await comment.fill(prefix + suffix)
  // Replacing four characters needs one extra space after FYI.
  await comment.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 7, 'forward'))
  await mention(page)
  await expect(page.locator('.toast')).toContainText('超过 2000 个字符')
  await expect(comment).toHaveValue(prefix + suffix)
  await expect(comment).toHaveJSProperty('selectionStart', 3)
  await expect(comment).toHaveJSProperty('selectionEnd', 7)

  await page.keyboard.press('Shift+ArrowRight')
  await mention(page)
  const expected = 'FYI @陈良 ' + suffix
  await expect(comment).toHaveValue(expected)
  await expect(comment).toHaveJSProperty('selectionStart', prefix.length)
  await expect(comment).toHaveJSProperty('selectionEnd', prefix.length)
  await page.keyboard.press('Control+Enter')
  await expect(comment).toHaveValue('')
  await expect(page.locator('.activity').first().locator('p')).toHaveText(expected)
})
