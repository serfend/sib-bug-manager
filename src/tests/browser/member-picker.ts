import { expect, type Page } from '@playwright/test'

export async function chooseMember(page: Page, field: string, name: string) {
  const trigger = page.getByRole('button', { name: field, exact: true })
  await trigger.click()
  const menu = page.getByRole('dialog', { name: field, exact: true })
  const search = menu.getByRole('searchbox', { name: '搜索' + field })
  await expect(search).toBeFocused()
  await search.fill(name)
  await menu.getByText(name, { exact: true }).click()
  await expect(trigger).toContainText(name)
}
