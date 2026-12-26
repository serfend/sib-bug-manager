import { expect, test, type Page } from '@playwright/test'
import { api, createIssue, login } from './account'

async function checkRow(page: Page, width: number, hidden: string[] = []) {
  await page.setViewportSize({ width, height: 812 })
  await page.evaluate(() => document.fonts.ready)
  const row = page.locator('tbody tr')
  for (const column of ['id', 'priority', 'state', 'owner', 'updated']) {
    const cell = row.locator('.col-' + column)
    if (hidden.includes(column)) await expect(cell).toHaveCount(0)
    else await expect(cell).toBeVisible()
  }
  await expect(row.locator('.comments')).toBeVisible()
  const overflow = await page
    .locator('.table-wrap, tbody td, tbody .quick, tbody .col-title > div')
    .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.className))
  expect(overflow, String(width)).toEqual([])

  const title = row.locator('.col-title button')
  if (width <= 700) {
    const wrapped = await title.evaluate(
      (el) =>
        el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) &&
        el.scrollHeight === el.clientHeight &&
        el.scrollWidth === el.clientWidth,
    )
    expect(wrapped, String(width)).toBe(true)
  } else {
    await expect(page.locator('thead')).toBeVisible()
    await expect(title).toHaveCSS('white-space', 'nowrap')
  }

  const action = row.locator('td.end button')
  const bounds = await action.evaluate((el) => {
    const { width, height, left, right } = el.getBoundingClientRect()
    const cell = el.closest('td')!.getBoundingClientRect()
    return { width, height, inside: left >= cell.left && right <= cell.right }
  })
  expect(bounds, String(width)).toEqual({ width: 32, height: 32, inside: true })
  await action.click({ position: { x: 31, y: 16 } })
  await expect(page.getByRole('button', { name: '查看详情' })).toBeVisible()
  await page.keyboard.press('Escape')
}

test('issue rows keep long titles and the full action button inside the list', async ({ page }) => {
  const owner = await login(page)
  const id = await createIssue(page, '窄屏列表' + 'W'.repeat(96), { owner })
  const comment = await page.request.post(api + 'changes', {
    data: { project: 1, kind: 'comment', targets: [{ id }], text: '复现步骤' },
  })
  expect(comment.ok()).toBeTruthy()
  await page.goto('/')
  await page.getByPlaceholder('搜索缺陷标题或编号').fill('SIB-' + id)
  await expect(page.locator('tbody .comments')).toHaveText('1')
  for (const width of [1440, 360, 320]) await checkRow(page, width)

  await page.getByRole('button', { name: '列表设置' }).click()
  const settings = page.getByRole('dialog', { name: '列表设置' })
  for (const name of ['紧凑模式', '编号', '状态']) {
    await settings.getByRole('button', { name, exact: true }).click()
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('.list-frame')).toHaveClass(/dense/)
  for (const width of [320, 360]) await checkRow(page, width, ['id', 'state'])
})
