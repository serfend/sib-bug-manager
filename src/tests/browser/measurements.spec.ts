import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test.beforeEach(async ({ page }) => {
  await login(page)
  await page.goto('/')
  await button(page, '新建缺陷').click()
  await page.getByLabel('缺陷标题', { exact: true }).fill('波形测试：电压下降时电流异常')
})

const delimiters = { CSV: ',', TXT: ' ', TSV: '\t', DAT: ';', LOG: '|' }
for (const [channel, title, unit, peak] of [['电流', '电流输出图', 'mA', '42'], ['电压', '电压图', 'V', '3.31']]) {
  test(channel + ' templates download and import directly in every supported format', async ({ page }) => {
    if (channel === '电压') await page.setViewportSize({ width: 320, height: 740 })
    await button(page, '导入' + channel).click()
    const trigger = button(page, '下载示例')
    const menu = page.getByRole('dialog', { name: '下载示例' })
    const input = page.getByLabel('选择' + title + '数据文件')
    await trigger.click()
    await expect(menu.getByRole('button')).toHaveCount(Object.keys(delimiters).length)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    for (const [format, delimiter] of Object.entries(delimiters)) {
      await trigger.click()
      const pending = page.waitForEvent('download')
      await menu.getByRole('button', { name: format + ' 模板' }).click()
      const download = await pending
      const name = channel + '导入模板.' + format.toLowerCase()
      expect(download.suggestedFilename()).toBe(name)
      await expect(menu).toBeHidden()
      const buffer = await readFile(await download.path())
      expect(buffer.toString('utf8').split(/\r?\n/)[0].trim()).toBe('时间(ms)' + delimiter + channel + '(' + unit + ')')
      await input.setInputFiles({ name, buffer, mimeType: 'text/plain' })
      await expect(page.locator('.measurement-source')).toContainText(name)
      await expect(page.locator('.measurement-chart canvas')).toHaveAccessibleName(title + '预览，单位 ' + unit + '，横轴 时间(ms)')
      await expect(page.locator('.measurement-stats')).toContainText('最大 ' + peak)
    }
    await expect(page.locator('.evidence-row')).toHaveCount(0)
  })
}

test('raw logs produce both chart attachments without sending the source data', async ({ page }) => {
  const uploads: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith('/attachments')) return
    uploads.push(request.headers()['x-sib-attachment-kind'] ?? 'general')
  })
  await button(page, '数据工具').click()
  await page.getByLabel('选择原始数据文件').setInputFiles({
    name: '采集.log', mimeType: 'text/plain',
    buffer: Buffer.from('t=0ms current=30mA voltage=3.3V\nt=20ms current=0.05A voltage=3150mV'),
  })
  for (const [channel, peak] of [['电流', '最大 50'], ['电压', '最大 3.3']]) {
    await button(page, '绘制' + channel).click()
    await expect(page.locator('.measurement-stats')).toContainText(peak)
    await button(page, '添加为附件').click()
  }
  await button(page, '关闭数据工具').click()
  await expect(page.locator('.evidence-row')).toHaveCount(2)
  expect(uploads).toEqual([])
  await page.getByRole('button', { name: /^预览待上传图片 电压/ }).click()
  const preview = page.getByRole('dialog', { name: '图片预览' })
  await expect(preview.getByRole('img')).toHaveJSProperty('naturalWidth', 1440)
  await button(page, '关闭预览').click()
  await button(page, '创建缺陷').click()
  await expect(page.locator('.drawer .evidence-row')).toHaveCount(2)
  expect(uploads).toEqual(['current-output', 'general'])
  await page.reload()
  const images = page.locator('.drawer .evidence-row img')
  await expect(images).toHaveCount(2)
  for (const img of await images.all()) {
    const response = await page.request.get(await img.evaluate((el: HTMLImageElement) => el.src))
    expect(response.ok()).toBeTruthy()
    expect((await response.body()).subarray(1, 4).toString()).toBe('PNG')
    await expect(img).toHaveJSProperty('naturalWidth', 1440)
  }
  await page.getByRole('button', { name: /^预览 电流/ }).click()
  await expect(preview.getByRole('img')).toHaveJSProperty('naturalWidth', 1440)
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
