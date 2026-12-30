import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const toggle = 'Control+Alt+m'

test('personal shortcuts record, reject conflicts, persist clearing and reset', async ({ page }, info) => {
  await login(page)
  await page.goto('/team#profile')
  await button(page, '配置').click()
  await button(page, '设置快捷键').click()
  await expect(page).toHaveURL(/#profile\/shortcuts$/)
  const calendar = button(page, '设置日历快捷键')
  await expect(calendar).toHaveText('未设置')
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('shortcuts.png'), animations: 'disabled' })
  await calendar.click()
  await page.keyboard.press('d')
  await expect(page.getByRole('alert')).toContainText('无效')
  await page.keyboard.press(toggle)
  await expect(page.getByRole('alert')).toContainText('即时沟通')
  await page.keyboard.press('Escape')
  await expect(calendar).toHaveText('未设置')
  await calendar.click()
  await page.keyboard.press('Control+Alt+d')
  await expect(calendar.locator('kbd')).toHaveText(['Ctrl', 'Alt', 'D'])
  await button(page, '清除全局搜索快捷键').click()
  await page.reload()
  await expect(button(page, '设置全局搜索快捷键')).toHaveText('未设置')
  await expect(calendar.locator('kbd')).toHaveText(['Ctrl', 'Alt', 'D'])
  await page.getByRole('searchbox', { name: '搜索快捷键' }).fill('日历')
  await page.keyboard.press('Control+Alt+d')
  await expect(page).toHaveURL(/#profile\/shortcuts$/)
  await page.getByRole('searchbox', { name: '搜索快捷键' }).fill('')
  await page.locator('.shortcut-heading h2').click()
  await page.keyboard.press('Control+Alt+d')
  await expect(page).toHaveURL(/#calendar$/)
  await page.goBack()
  await button(page, '恢复默认').click()
  await button(page, '确认恢复').click()
  await expect(calendar).toHaveText('未设置')
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: '全局搜索' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 375, height: 810 })
  await expect(calendar).toBeVisible()
  expect(await page.locator('.shortcut-settings').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.reload()
  await expect(calendar).toBeVisible()
  await page.screenshot({ path: info.outputPath('shortcuts-mobile.png'), animations: 'disabled' })
})

test('shortcut availability follows inherited menu visibility and custom labels', async ({ page }) => {
  await login(page)
  await page.route('**/team/api/sync**', async route => {
    const response = await route.fetch()
    const data = await response.json()
    data.menuCatalog = { items: [
      { key: '即时沟通', hidden: true }, { key: '缺陷跟踪', disabled: true }, { key: '项目概览', label: '项目主页' },
    ] }
    await route.fulfill({ response, json: data })
  })
  await page.goto('/team#profile/shortcuts')
  await expect(button(page, '设置项目主页快捷键')).toBeVisible()
  await expect(page.locator('.shortcut-settings')).not.toContainText(/即时沟通|缺陷管理|新建缺陷/)
  await page.keyboard.press(toggle)
  await page.keyboard.press('Control+Alt+3')
  await expect(page).toHaveURL(/#profile\/shortcuts$/)
  await page.keyboard.press('Control+Alt+2')
  await expect(button(page, '项目主页')).toHaveAttribute('aria-current', 'page')
})

test('one shortcut returns from chat or minimizes and restores floating chat without losing drafts', async ({ page }) => {
  await login(page)
  await page.goto('/team#profile/shortcuts')
  await expect(button(page, '恢复默认')).toBeVisible()
  await page.keyboard.press(toggle)
  await expect(page).toHaveURL(/#chat$/)
  await button(page, '项目群').click()
  const input = page.getByRole('textbox', { name: '输入消息' })
  await input.fill('草稿不发送')
  await page.keyboard.press(toggle)
  await expect(page).toHaveURL(/#profile\/shortcuts$/)
  await button(page, '返回配置').click()
  await button(page, '常驻悬浮窗').click()
  await expect(input).toHaveText('草稿不发送')
  await page.keyboard.press(toggle)
  await expect(button(page, '展开即时沟通')).toBeVisible()
  await page.keyboard.press(toggle)
  await expect(input).toHaveText('草稿不发送')
  await expect(page).toHaveURL(/#profile\/settings$/)
})

test('capture releases the stream immediately and exports only the annotated, redacted crop', async ({ page }, info) => {
  await login(page)
  await page.goto('/team#profile/shortcuts')
  await expect(button(page, '恢复默认')).toBeVisible()
  const image = await page.screenshot({ animations: 'disabled' })
  // Only use the isolated test page, not the operator's screen or clipboard.
  await page.evaluate(async png => {
    const source = new Image()
    source.src = 'data:image/png;base64,' + png
    await source.decode()
    const canvas = document.createElement('canvas')
    canvas.width = source.width
    canvas.height = source.height
    navigator.mediaDevices.getDisplayMedia = async () => {
      const stream = canvas.captureStream()
      const draw = () => {
        if (!stream.active) return
        canvas.getContext('2d')!.drawImage(source, 0, 0)
        requestAnimationFrame(draw)
      }
      draw()
      Object.assign(window, { testStream: stream })
      return stream
    }
    navigator.clipboard.write = async ([item]) => {
      const image = await createImageBitmap(await item.getType('image/png'))
      const output = document.createElement('canvas')
      output.width = image.width
      output.height = image.height
      const ctx = output.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      Object.assign(window, { crop: [image.width, image.height, ...ctx.getImageData(140, 90, 1, 1).data] })
    }
  }, image.toString('base64'))
  async function drag(x: number, y: number, toX: number, toY: number) {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(toX, toY, { steps: 4 })
    await page.mouse.up()
  }
  await page.keyboard.press('Control+Alt+s')
  await expect(button(page, '全屏')).toBeVisible()
  expect(await page.evaluate(() => window.testStream.getTracks()[0].readyState)).toBe('ended')
  await drag(274, 82, 1390, 615)
  await button(page, '纯黑遮挡').click()
  await drag(397, 163, 435, 185)
  await button(page, '隐私遮挡').click()
  await drag(397, 114, 465, 157)
  await button(page, '矩形').click()
  await drag(293, 348, 805, 395)
  await button(page, '箭头').click()
  await drag(930, 258, 810, 361)
  await page.keyboard.press('Control+z')
  await expect(button(page, '重做')).toBeEnabled()
  await page.keyboard.press('Control+y')
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('editor.png'), animations: 'disabled' })
  await page.keyboard.press('Control+c')
  await expect(page.locator('.capture-editor')).toHaveCount(0)
  expect(await page.evaluate(() => window.crop)).toEqual([1116, 533, 0, 0, 0, 255])
  await button(page, '截图').click()
  await expect(button(page, '全屏')).toBeVisible()
  await page.keyboard.press('Control+a')
  await expect(page.locator('.capture-box span')).toHaveText('1440 × 900')
  await page.keyboard.press('Enter')
  await expect(page.locator('.capture-editor')).toHaveCount(0)
  for (const [format, signature] of [['jpg', 'ffd8ff'], ['bmp', '424d']]) {
    await button(page, '截图').click()
    await expect(button(page, '全屏')).toBeVisible()
    await drag(120, 180, 540, 410)
    await drag(540, 410, 620, 480)
    await expect(page.locator('.capture-box span')).toHaveText('500 × 300')
    await button(page, '文字').click()
    await page.mouse.click(200, 255)
    await page.getByLabel('标注文字').fill('待确认')
    await page.keyboard.press('Enter')
    await expect(button(page, '撤销')).toBeEnabled()
    await page.getByLabel('保存格式').selectOption(format)
    const saved = page.waitForEvent('download')
    await page.keyboard.press('Control+s')
    const file = await saved
    expect(file.suggestedFilename()).toMatch(new RegExp('[.]' + format + '$'))
    expect((await readFile(await file.path())).toString('hex', 0, signature.length / 2)).toBe(signature)
    await expect(page.locator('.capture-editor')).toHaveCount(0)
  }
  await button(page, '截图').click()
  await expect(button(page, '全屏')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.capture-editor')).toHaveCount(0)
})
