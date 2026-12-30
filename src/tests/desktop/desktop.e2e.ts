import { _electron, expect, test } from '@playwright/test'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { startService } from '../../api/service.mjs'

test('quitting with a draft can be cancelled from the tray and confirmed later', async ({}, testInfo) => {
  const executablePath = process.env.SIB_TEST_EXE
  const desktop = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + testInfo.outputPath('profile')],
    env: { ...process.env, PORT: '0', SIB_DB: ':memory:', SIB_SERVER_URL: '' },
    timeout: 12000,
  })
  try {
    const page = await desktop.firstWindow()
    // Electron's will-prevent-unload handler owns the decision, not Playwright's auto-dismiss.
    page.on('dialog', (prompt) => {
      if (prompt.type() !== 'beforeunload') void prompt.dismiss()
    })
    await desktop.evaluate(({ dialog }) => {
      globalThis.prompts = []
      dialog.showMessageBoxSync = (_window, options) => {
        globalThis.prompts.push(options.buttons)
        return globalThis.prompts.length === 1 ? 0 : 1
      }
    })
    await page.getByLabel('首个项目名称').fill('退出确认')
    await page.getByLabel('姓名', { exact: true }).fill('管理员')
    await page.getByLabel('登录账号').fill('owner')
    await page.getByLabel('密码', { exact: true }).fill('SibTrack-test-account')
    await page.getByRole('button', { name: '创建并登录' }).click()
    await page.getByRole('button', { name: '新建缺陷' }).click()
    const title = page.getByPlaceholder('简要描述遇到的问题')
    await title.fill('尚未提交的缺陷')
    const hide = () => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    const visible = () => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
    await hide()
    await expect.poll(visible).toBe(false)
    await desktop.evaluate(({ app }) => app.quit())
    await expect.poll(visible).toBe(true)
    expect(await desktop.evaluate(() => globalThis.prompts)).toEqual([['继续编辑', '放弃并离开']])
    await expect(title).toHaveValue('尚未提交的缺陷')
    await hide()
    await expect.poll(visible).toBe(false)
  } finally {
    await desktop.close()
  }
})

test('desktop serves its own frontend when connected to an API-only backend', async ({}, testInfo) => {
  // The API needs the frontend origin before Electron starts its static server.
  const reservation = createServer().listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const web = 'http://127.0.0.1:' + (reservation.address() as AddressInfo).port
  reservation.close()
  await once(reservation, 'close')
  const api = await startService({ filename: ':memory:', port: 0, allowedOrigins: web })
  const executablePath = process.env.SIB_TEST_EXE
  try {
    const app = await _electron.launch({
      executablePath,
      args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + testInfo.outputPath('profile')],
      env: { ...process.env, SIB_SERVER_URL: api.url, SIB_WEB_PORT: new URL(web).port },
      timeout: 12000,
    })
    try {
      const page = await app.firstWindow()
      await expect(page.locator('h1')).toHaveText('创建团队空间')
      await expect(page).toHaveURL(web + '/team')
      expect(await page.evaluate(() => window.SIB_CONFIG?.apiHost)).toBe(api.url)
      expect((await fetch(web + '/api/health')).status).toBe(404)
    } finally {
      await app.close()
    }
    expect((await fetch(api.url + '/api/health')).status).toBe(200)
  } finally {
    await api.close()
  }
})

test('desktop hosts shared web UI, receives assignments in tray and opens the right issue', async ({
  browser,
}, testInfo) => {
  const executablePath = process.env.SIB_TEST_EXE
  const app = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + testInfo.outputPath('profile')],
    env: { ...process.env, PORT: '0', SIB_DB: ':memory:', SIB_SERVER_URL: '' },
    timeout: 12000,
  })
  try {
    const page = await app.firstWindow()
    const web = await browser.newPage()
    await page.waitForURL('**/team')
    const origin = new URL(page.url()).origin
    const api = origin + '/team/api/'
    const password = 'SibTrack-test-account'
    await page.getByLabel('首个项目名称').fill('客户端')
    await page.getByLabel('姓名', { exact: true }).fill('管理员')
    await page.getByLabel('登录账号').fill('owner')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '创建并登录' }).click()
    await expect(page.locator('.account')).toContainText('管理员')
    const owner = await web.request.post(api + 'auth/login', { data: { login: 'owner', password } })
    const { member } = await owner.json()
    const project = await web.request.post(api + 'changes', { data: { kind: 'project', name: '服务端' } })
    const { result: projectId } = await project.json()
    const invite = await web.request.post(api + 'admin/invites', {
      data: { project: projectId, role: '开发工程师' },
    })
    const { code } = await invite.json()
    await web.request.post(api + 'auth/register', { data: { code, name: '开发', login: 'dev', password } })
    await web.goto(origin)
    await expect(web.locator('.account')).toContainText('开发')
    expect(await page.locator('script[type=module]').first().getAttribute('src')).toEqual(
      await web.locator('script[type=module]').first().getAttribute('src'),
    )
    expect(await web.evaluate(() => typeof window.sibDesktop)).toBe('undefined')
    expect(await page.evaluate(() => typeof window.sibDesktop?.notify)).toBe('function')
    expect(await page.evaluate(() => typeof window.require)).toBe('undefined')

    // Replace only OS delivery. The renderer, preload, IPC, main and click listeners run unchanged.
    await app.evaluate(({ Notification, Tray }) => {
      globalThis.receipts = []
      Notification.isSupported = () => true
      Notification.prototype.show = function () {
        if (globalThis.failToast) {
          this.emit('failed', {}, 'test')
          return
        }
        globalThis.receipts.push(this)
        this.emit('show', {})
      }
      Tray.prototype.displayBalloon = function (options) {
        if (!options.content) throw Error('missing balloon content')
        globalThis.balloon = this
      }
    })
    await page.locator('.bell').click()
    await page.getByLabel('桌面通知范围').selectOption('direct')
    await page.getByRole('checkbox', { name: '显示通知内容' }).uncheck()
    await page.reload()
    await page.locator('.bell').click()
    await expect(page.getByLabel('桌面通知范围')).toHaveValue('direct')
    await expect(page.getByRole('checkbox', { name: '显示通知内容' })).not.toBeChecked()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
    await expect.poll(visible).toBe(false)
    const title = '来自浏览器的跨项目分派'
    const response = await web.request.post(api + 'changes', {
      data: { project: projectId, kind: 'create', fields: { owner: member, title } },
    })
    const { result } = await response.json()
    expect(result).toBeGreaterThan(0)
    await expect.poll(() => app.evaluate(() => globalThis.receipts.length)).toBe(1)
    expect(await app.evaluate(() => globalThis.receipts[0].body)).not.toContain(title)
    await app.evaluate(() => globalThis.receipts[0].emit('click', {}))
    await expect.poll(visible).toBe(true)
    await expect(page.locator('.issue-title')).toHaveText(title)
    await expect(page.locator('.crumbs')).toContainText('服务端')
    await expect(page).toHaveURL(new RegExp('#' + result + '$'))
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(page.getByLabel('桌面通知范围')).toHaveValue('direct')
    await expect(page.locator('.project')).toContainText('客户端')
    await app.evaluate(() => {
      globalThis.failToast = true
    })
    await page.getByText('发送测试通知').click()
    await expect(page.locator('.toast')).toContainText('已发出')
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await app.evaluate(() => globalThis.balloon.emit('balloon-click'))
    await expect(page.getByLabel('桌面通知范围')).toBeVisible()
    await web.close()
  } finally {
    await app.close()
  }
})

test('desktop team sessions accept browser assignments and share authenticated attachments', async ({
  browser,
}, testInfo) => {
  const executablePath = process.env.SIB_TEST_EXE
  const app = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + testInfo.outputPath('profile')],
    env: { ...process.env, PORT: '0', SIB_DB: ':memory:', SIB_SERVER_URL: '' },
    timeout: 12000,
  })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ Notification }) => {
      globalThis.receipts = []
      Notification.isSupported = () => true
      Notification.prototype.show = function () {
        globalThis.receipts.push(this)
        this.emit('show', {})
      }
    })
    await expect(page.locator('h1')).toHaveText('创建团队空间')
    const password = 'SibTrack-test-account'
    await page.getByLabel('首个项目名称').fill('桌面测试')
    await page.getByLabel('姓名', { exact: true }).fill('章欣')
    await page.getByLabel('登录账号').fill('zhang')
    await page.getByLabel('密码', { exact: true }).fill(password)
    await page.getByRole('button', { name: '创建并登录' }).click()
    await expect(page.locator('tbody tr')).toHaveCount(0)
    await page.getByRole('button', { name: '成员与设置', exact: true }).click()
    await page.getByRole('button', { name: '项目成员', exact: true }).click()
    await page.getByRole('button', { name: '邀请成员' }).click()
    await page.getByRole('button', { name: '生成邀请' }).click()
    const url = new URL(await page.getByLabel('邀请链接').inputValue())
    const peer = await browser.newPage()
    await peer.goto(url.href)
    await peer.getByLabel('姓名', { exact: true }).fill('关旭')
    await peer.getByLabel('登录账号').fill('guan')
    await peer.getByLabel('密码', { exact: true }).fill(password)
    await peer.getByRole('button', { name: '接受邀请' }).click()
    await expect(peer.locator('.account')).toContainText('关旭')
    await page.getByRole('button', { name: '完成', exact: true }).click()
    const response = await peer.request.get(url.origin + '/team/api/workspace')
    const { members } = await response.json()
    const owner = members.find((m) => m.name === '章欣').id
    const title = '团队空间桌面分派验证'
    const created = await peer.request.post(url.origin + '/team/api/changes', {
      data: { project: 1, kind: 'create', fields: { owner, title } },
    })
    expect(created.ok()).toBeTruthy()
    await expect.poll(() => app.evaluate(() => globalThis.receipts.length)).toBe(1)
    await app.evaluate(() => globalThis.receipts[0].emit('click', {}))
    await expect(page.locator('.issue-title')).toHaveText(title)
    const log = '桌面端日志：成功收到分派'
    await page.locator('input[type=file][aria-label=选择附件]').setInputFiles({
      name: '测试日志.log',
      mimeType: 'text/plain',
      buffer: Buffer.from(log),
    })
    await expect(page.getByRole('button', { name: '下载 测试日志.log' })).toBeVisible()
    const attachments = url.origin + '/team/api/issues/' + (await created.json()).result + '/attachments'
    const responseFiles = await peer.request.get(attachments)
    const file = (await responseFiles.json()).attachments[0]
    expect(await (await peer.request.get(attachments + '/' + file.id)).text()).toBe(log)
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('button', { name: '账号菜单' }).click()
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page.locator('h1')).toHaveText('登录团队空间')
    await peer.close()
  } finally {
    await app.close()
  }
})
