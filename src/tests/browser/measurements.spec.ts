import { expect, test, type Page } from '@playwright/test'
import { login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test.beforeEach(async ({ page }) => {
  await login(page)
  await page.goto('/')
  await button(page, '新建缺陷').click()
  await page.getByLabel('缺陷标题', { exact: true }).fill('波形测试：电压下降时电流异常')
})

test('mixed CSV columns switch channels locally and render on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await button(page, '导入电流').click()
  await page.getByLabel('选择电流输出图数据文件').setInputFiles({
    name: '测试.csv', mimeType: 'text/csv',
    buffer: Buffer.from('时间(ms),电流(mA),电压(V)\n0,21,3.3\n1,42,3.22\n2,32,3.28'),
  })
  await expect(page.locator('.measurement-stats')).toContainText('最大 42')
  await button(page, '导入电压').click()
  await expect(page.locator('.measurement-stats')).toContainText('最小 3.22')
  const canvas = page.locator('.measurement-chart canvas')
  const linePixels = await canvas.evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height)
    let blue = 0
    for (let i = 0; i < data.length; i += 4) if (data[i + 2] - data[i] > 120) blue++
    return blue
  })
  expect(linePixels).toBeGreaterThan(500)
  const body = page.locator('.dialog .dialog-body')
  expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  const download = page.waitForEvent('download')
  await button(page, '下载 PNG').click()
  expect((await download).suggestedFilename()).toMatch(/^电压.*\.png$/)
})
