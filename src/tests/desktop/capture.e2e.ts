import { _electron, expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('capture uses an isolated editor, releases shortcuts and restores the hidden workspace', async ({}, info) => {
  const executablePath = process.env.SIB_TEST_EXE
  const desktop = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + info.outputPath('profile')],
    env: { ...process.env, PORT: '0', SIB_DB: ':memory:', SIB_SERVER_URL: '' },
  })
  try {
    const page = await desktop.firstWindow()
    const target = info.outputPath('capture.png')
    await desktop.evaluate(({ BrowserWindow, clipboard, desktopCapturer, globalShortcut, dialog, screen }, path) => {
      const main = BrowserWindow.getAllWindows()[0]
      const primary = screen.getPrimaryDisplay()
      screen.getAllDisplays = () => [primary]
      globalThis.visible = () => main.isVisible()
      globalThis.shortcuts = new Map()
      globalShortcut.register = (key, cb) => {
        if (key === 'Ctrl+Alt+Q') return false
        globalThis.shortcuts.set(key, cb)
        return true
      }
      globalShortcut.unregister = key => globalThis.shortcuts.delete(key)
      desktopCapturer.getSources = async () => [{ thumbnail: await main.webContents.capturePage() }]
      clipboard.writeImage = image => { globalThis.copied = image.getSize() }
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
    }, target)
    await page.getByLabel('首个项目名称').fill('桌面验收')
    await page.getByLabel('姓名', { exact: true }).fill('林晓')
    await page.getByLabel('登录账号').fill('owner')
    await page.getByLabel('密码', { exact: true }).fill('SibTrack-test-account')
    await page.getByRole('button', { name: '创建并登录' }).click()
    await page.getByRole('button', { name: '个人主页', exact: true }).click()
    await page.getByRole('button', { name: '快捷键', exact: true }).click()
    const hide = page.getByLabel('截图时隐藏主窗口')
    await expect(hide).toBeVisible()
    const keys = () => desktop.evaluate(() => Array.from(globalThis.shortcuts.keys()))
    await expect.poll(keys).toEqual(['Ctrl+Alt+S'])
    const bind = page.getByRole('button', { name: '设置截图快捷键' })
    await bind.click()
    await expect.poll(keys).toEqual([])
    await page.keyboard.press('Control+Alt+q')
    await expect(page.getByRole('alert')).toContainText('被占用')
    await bind.click()
    await page.keyboard.press('Control+Alt+j')
    await expect.poll(keys).toEqual(['Ctrl+Alt+J'])
    await hide.check()
    await page.mouse.move(0, 0)
    await page.screenshot({ path: info.outputPath('desktop-shortcuts.png'), animations: 'disabled' })
    const visible = () => desktop.evaluate(() => globalThis.visible())
    const opened = desktop.waitForEvent('window')
    await desktop.evaluate(() => globalThis.shortcuts.get('Ctrl+Alt+J')())
    const editor = await opened
    await editor.getByRole('button', { name: '全屏' }).click()
    const bounds = await desktop.evaluate(({ BrowserWindow, screen }) => ({
      overlay: BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('file:'))?.getBounds(),
      desktop: screen.getPrimaryDisplay().bounds,
    }))
    expect(bounds.overlay).toEqual(bounds.desktop)
    expect(await editor.evaluate(() => window.sibDesktop)).toBeUndefined()
    expect(await page.evaluate(() => window.captureWindow)).toBeUndefined()
    await expect.poll(visible).toBe(false)
    await editor.getByRole('button', { name: '另存为图片' }).click()
    await expect.poll(visible).toBe(true)
    expect((await readFile(target)).subarray(1, 4).toString()).toBe('PNG')
    const again = desktop.waitForEvent('window')
    await page.getByRole('button', { name: '截图', exact: true }).click()
    const second = await again
    await second.getByRole('button', { name: '全屏' }).click()
    await second.getByRole('button', { name: '完成并复制' }).click()
    await expect.poll(visible).toBe(true)
    expect(await desktop.evaluate(() => globalThis.copied.width)).toBeGreaterThan(500)
    await page.getByRole('button', { name: '清除截图快捷键' }).click()
    await expect.poll(keys).toEqual([])
  } finally { await desktop.close() }
})

test('desktop selection spans mixed-DPI screens, including the higher screen left of the origin', async ({}, info) => {
  test.skip(process.platform !== 'win32', 'Windows physical desktop coordinates')
  const executablePath = process.env.SIB_TEST_EXE
  const desktop = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + info.outputPath('profile')],
    env: { ...process.env, PORT: '0', SIB_DB: ':memory:', SIB_SERVER_URL: '' },
  })
  try {
    const page = await desktop.firstWindow()
    await desktop.evaluate(({ BrowserWindow, globalShortcut }) => {
      const main = BrowserWindow.getAllWindows()[0]
      main.setContentSize(1000, 700)
      globalShortcut.register = (_, cb) => { globalThis.trigger = cb; return true }
      globalShortcut.unregister = () => {}
    })
    await page.getByLabel('首个项目名称').fill('多屏验收')
    await page.getByLabel('姓名', { exact: true }).fill('林晓')
    await page.getByLabel('登录账号').fill('owner')
    await page.getByLabel('密码', { exact: true }).fill('SibTrack-test-account')
    await page.getByRole('button', { name: '创建并登录' }).click()
    await page.getByRole('button', { name: '日历', exact: true }).click()
    await expect(page.locator('.fc-daygrid')).toBeVisible()
    await page.mouse.move(0, 0)
    await desktop.evaluate(async ({ BrowserWindow }) => {
      globalThis.leftImage = await BrowserWindow.getAllWindows()[0].webContents.capturePage()
    })
    await page.getByRole('button', { name: '个人主页', exact: true }).click()
    await page.getByRole('button', { name: '快捷键', exact: true }).click()
    await expect(page.getByLabel('截图时隐藏主窗口')).toBeVisible()
    await page.mouse.move(0, 0)
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1)
      .map(a => a.finished.catch(() => {}))))
    await desktop.evaluate(async ({ screen, desktopCapturer, BrowserWindow, clipboard, nativeImage }) => {
      const main = BrowserWindow.getAllWindows()[0]
      const rightImage = await main.webContents.capturePage()
      const left = { id: 11, bounds: { x: -1200, y: -72, width: 1200, height: 840 }, scaleFactor: 1.25 }
      const right = { id: 22, bounds: { x: 0, y: 0, width: 1000, height: 700 }, scaleFactor: 1.5 }
      screen.getAllDisplays = () => [left, right]
      screen.getDisplayNearestPoint = () => right
      screen.dipToScreenRect = (_, bounds) => bounds === left.bounds ?
        { x: -1500, y: -90, width: 1500, height: 1050 } : { x: 0, y: 0, width: 1500, height: 1050 }
      screen.screenToDipRect = (_, rect) => {
        globalThis.extent = rect
        return { x: 0, y: 0, width: 2000, height: 760 }
      }
      // Reverse source order. Only the two isolated app snapshots are exposed.
      const tile = image => nativeImage.createFromBuffer(image.toPNG()).resize({ width: 1500, height: 1050 })
      const a = tile(globalThis.leftImage), b = tile(rightImage)
      desktopCapturer.getSources = async () => [
        { display_id: '22', thumbnail: b }, { display_id: '11', thumbnail: a },
      ]
      clipboard.writeImage = image => {
        const crop = (source, x, y) => source.crop({ x, y, width: 120, height: 110 }).toBitmap()
        globalThis.result = {
          ...image.getSize(),
          left: crop(image, 20, 60).equals(crop(a, 920, 270)),
          right: crop(image, 650, 60).equals(crop(b, 50, 180)),
        }
      }
      main.hide()
    })
    const opened = desktop.waitForEvent('window')
    await desktop.evaluate(() => globalThis.trigger())
    const editor = await opened
    const selection = editor.locator('.capture-box span')
    await expect(editor.getByRole('button', { name: '全屏' })).toBeVisible()
    expect(await desktop.evaluate(() => globalThis.extent)).toEqual({ x: -1500, y: -90, width: 3000, height: 1140 })
    await editor.keyboard.press('Space')
    await expect(editor.getByRole('toolbar')).toBeHidden()
    await editor.mouse.move(1500, 718)
    await editor.mouse.down()
    await editor.mouse.move(1999, 759)
    await editor.mouse.up()
    await expect(selection).toHaveText('750 × 63')
    await expect(editor.getByRole('toolbar')).toBeVisible()
    await editor.keyboard.press('Control+a')
    await expect(selection).toHaveText('3000 × 1140')
    // The overlay is destroyed on keydown, before a corresponding keyup can arrive.
    await Promise.all([editor.waitForEvent('close'), editor.keyboard.down('Escape')])
    const next = desktop.waitForEvent('window')
    await desktop.evaluate(() => globalThis.trigger())
    const second = await next
    await expect(second.getByRole('button', { name: '全屏' })).toBeVisible()
    await expect.poll(() => desktop.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some(w => w.webContents.getURL().startsWith('file:') && w.isVisible()))).toBe(true)
    await second.mouse.click(20, 20)
    await expect(second.locator('.capture-box span')).toHaveText('1500 × 1050')
    await second.mouse.move(1440, 490)
    await second.mouse.down()
    await second.mouse.move(600, 140, { steps: 6 })
    await second.mouse.up()
    await expect(second.locator('.capture-box span')).toHaveText('1260 × 525')
    const bar = (await second.getByRole('toolbar').boundingBox())!
    expect(bar.x + bar.width).toBeLessThanOrEqual(1000)
    await second.screenshot({ path: info.outputPath('cross-screen.png') })
    await second.getByRole('button', { name: '完成并复制' }).click()
    await expect.poll(() => desktop.evaluate(() => globalThis.result)).toEqual({
      width: 1260, height: 525, left: true, right: true,
    })
  } finally { await desktop.close() }
})
