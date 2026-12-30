import { expect, test, type Page } from '@playwright/test'
import { login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const views = (page: Page) => button(page, '自定义视图')
const search = (page: Page) => page.getByPlaceholder('搜索缺陷标题或编号')

async function choose(page: Page, name: string) {
  await views(page).click()
  await page.locator('.view-menu').getByRole('button', { name, exact: true }).click()
}

async function saveAs(page: Page, name: string) {
  await choose(page, '保存为新视图')
  await page.getByLabel('视图名称').fill(name)
  await button(page, '保存').click()
  await expect(views(page)).toHaveAttribute('title', name)
}

async function openPair(page: Page) {
  await login(page)
  await page.goto('/')
  await page.getByRole('button', { name: '标签筛选' }).click()
  await page.getByRole('button', { name: '线上问题', exact: true }).click()
  await search(page).fill('原条件')
  await saveAs(page, '分诊')

  const other = await page.context().newPage()
  await other.goto('/')
  await choose(other, '分诊')
  await expect(search(other)).toHaveValue('原条件')
  return other
}

async function update(page: Page, query: string, name = '分诊') {
  await search(page).fill(query)
  await choose(page, '更新当前视图')
  await expect(views(page)).toHaveAttribute('title', name)
}

test('a pending delete cannot remove a view updated under the same name in another tab', async ({ page }) => {
  const other = await openPair(page)
  await choose(page, '删除 分诊')
  await expect(page.getByRole('dialog', { name: '删除视图' })).toBeVisible()
  await update(other, '新版条件')
  await button(page, '删除').click()
  await expect(page.getByRole('alert')).toContainText('未删除')
  await expect(button(page, '删除')).toBeDisabled()
  await button(page, '取消').click()
  await expect(search(page)).toHaveValue('原条件')

  await page.reload()
  await choose(page, '分诊')
  await expect(search(page)).toHaveValue('新版条件')
  await choose(page, '删除 分诊')
  await button(page, '删除').click()
  await expect(views(page)).toHaveAttribute('title', '自定义视图')
})

test('a storage event cannot rebase local edits, which can be saved separately', async ({ page }) => {
  const other = await openPair(page)
  await search(page).fill('本页修改')
  await update(other, '新版条件')
  await views(page).click()
  await expect(page.locator('.view-menu').getByRole('status')).toContainText('有更新')
  await button(page, '更新当前视图').click()
  await expect(page.locator('.toast')).toContainText('重新应用最新视图或保存为新视图')
  await expect(views(page)).toHaveAttribute('title', '分诊（未保存）')
  await expect(search(page)).toHaveValue('本页修改')
  await saveAs(page, '本页副本')

  await other.reload()
  await choose(other, '分诊')
  await expect(search(other)).toHaveValue('新版条件')
  await choose(other, '本页副本')
  await expect(search(other)).toHaveValue('本页修改')
})

test('rename and tag navigation preserve the baseline until the latest view is applied', async ({ page }) => {
  const other = await openPair(page)
  await choose(page, '重命名 分诊')
  await page.getByLabel('视图名称').fill('待跟进')
  await update(other, '新版条件')
  await button(page, '保存').click()
  await expect(views(page)).toHaveAttribute('title', '待跟进（有更新）')
  await button(page, '清空筛选').click()
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 客户端')
  await expect(views(page)).toHaveAttribute('title', '待跟进（未保存）')
  await choose(page, '更新当前视图')
  await expect(page.locator('.toast')).toContainText('重新应用最新视图')

  await choose(page, '待跟进')
  await expect(page.locator('h1')).toHaveText('线上问题')
  await expect(search(page)).toHaveValue('新版条件')
  await update(page, '再次更新', '待跟进')
  await update(page, '最终条件', '待跟进')
  await other.reload()
  await choose(other, '待跟进')
  await expect(search(other)).toHaveValue('最终条件')
})
