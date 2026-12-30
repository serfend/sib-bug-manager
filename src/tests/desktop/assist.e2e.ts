import { _electron, expect, test } from '@playwright/test'

test('desktop screen sharing requires a source and explicit native confirmation', async ({}, info) => {
  const executablePath = process.env.SIB_TEST_EXE
  const desktop = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + info.outputPath('profile')],
    env: { ...process.env, PORT: '0', SIB_DB: ':memory:', SIB_SERVER_URL: '' },
  })
  try {
    const page = await desktop.firstWindow()
    await expect(page.locator('h1')).toHaveText('创建团队空间')
    await desktop.evaluate(({ BrowserWindow, desktopCapturer, Menu, dialog }) => {
      globalThis.prompts = []
      // The isolated test window is the only source; never enumerate the desktop.
      const id = BrowserWindow.getAllWindows()[0].getMediaSourceId()
      desktopCapturer.getSources = async () => [{ id, name: '测试窗口' }]
      Menu.buildFromTemplate = items => ({
        popup({ callback }) {
          items.find(item => item.label?.includes('测试窗口')).click()
          callback()
        },
      })
      dialog.showMessageBox = async (_window, options) => {
        globalThis.prompts.push([options.message, options.defaultId, options.cancelId])
        return { response: globalThis.prompts.length === 1 ? 0 : 1 }
      }
    })
    const request = () => page.evaluate(async () => {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        stream.getTracks().forEach(track => track.stop())
        return 'granted'
      } catch (e) { return (e as Error).message }
    })
    expect(await request()).not.toBe('granted')
    expect(await desktop.evaluate(() => globalThis.prompts)).toEqual([['共享此窗口？', 0, 0]])
    expect(await request()).toBe('granted')
    await page.evaluate(() => window.addEventListener('sib:stop-sharing', () => { document.body.dataset.stopped = 'true' }))
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide())
    await expect(page.locator('body')).toHaveAttribute('data-stopped', 'true')
  } finally {
    await desktop.close()
  }
})
