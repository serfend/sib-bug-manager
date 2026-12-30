import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { toolChunkSize, toolDirectLimit, toolLimits } from '../../shared/team-tools.mjs'

async function seedFiles(page: Page, endpoint: string, headers: Record<string, string>) {
  for (const [title, version, description, name, signature, kb] of [
    ['接口调试配置', '1.0', '联调环境的接口参数与请求示例', 'api-config.json', '{}', 3],
    ['测试环境搭建手册', '2.1', '环境依赖、安装步骤与常见问题', '环境搭建指南.pdf', '%PDF', 852],
    ['回归测试记录表', '3.0', '记录测试范围、执行结果与遗留问题', '回归测试模板.xlsx', 'PK\x03\x04', 48],
    ['设备驱动包', '5.2.0', '适用于 Windows 10 和 Windows 11 的 USB 驱动', 'usb-drivers.zip', 'PK\x03\x04', 4200],
    ['串口日志分析器', '2.4.1', '按时间和关键字定位设备异常日志', 'serial-log.exe', 'MZ', 1024],
  ] as const) {
    const buffer = Buffer.alloc(kb * 1024, 32)
    buffer.write(signature)
    const response = await page.request.post(endpoint, { headers, multipart: {
      title, version, description, file: { name, mimeType: 'application/octet-stream', buffer },
    } })
    expect(response.status()).toBe(201)
  }
}

test('tool management publishes through a size-limited proxy and supports the full file lifecycle', async ({ page }, info) => {
  const frontend = webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null })
  const app = await startService({ port: 0, filename: ':memory:', frontend })
  const url = app.url + '/team'
  const endpoint = url + '/api/tools'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const table = page.getByRole('table', { name: '团队工具列表' })
  const screenshot = async (name: string) => {
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
  }
  try {
    const registration = await page.request.post(url + '/api/auth/register', {
      data: { login: 'owner', name: '周燕', password: 'SibTrack-tool-test', project: '终端质量中心' },
    })
    const headers = { 'X-Sib-Actor': String((await registration.json()).member) }
    await seedFiles(page, endpoint, headers)
    await page.goto(url)
    await button('系统管理').click()
    await button('工具管理').click()
    await expect(table.locator('tbody tr')).toHaveCount(5)
    await button('添加工具').click()
    const file = { name: 'mpc-hc64.exe', mimeType: 'application/octet-stream', buffer: Buffer.alloc(Math.round(13.6 * 1024 ** 2)) }
    file.buffer.write('MZ')
    file.buffer.write('end', file.buffer.length - 3)
    await page.getByLabel('选择工具文件').setInputFiles(file)
    await expect(dialog.getByLabel('工具名称')).toHaveValue('mpc-hc64')
    const title = 'MP4 播放测试工具'
    await dialog.getByLabel('工具名称').fill(title)
    await dialog.getByLabel('版本', { exact: true }).fill('1.0.0')
    await dialog.getByLabel('工具说明').fill('验证 MP4 视频播放、音画同步与进度跳转')
    await screenshot('upload')
    const parts: number[] = []
    const publishes: number[] = []
    await page.route(endpoint + '**', route => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      const size = request.postDataBuffer()!.length
      const sizes = request.url().startsWith(endpoint + '/uploads/') ? parts : publishes
      sizes.push(size)
      if (size > toolChunkSize) return route.fulfill({ status: 413, contentType: 'text/html', body: '<h1>413</h1>' })
      return route.continue()
    })
    await button('上传并发布').click()
    await expect(dialog).toHaveCount(0)
    const chunks = Math.ceil(file.buffer.length / toolChunkSize)
    expect(parts).toHaveLength(chunks)
    expect(publishes).toHaveLength(1)
    await button('刷新工具列表').click()
    await expect(table.locator('tbody tr')).toHaveCount(6)
    await expect(button('下载 ' + title)).toHaveCount(0)
    await button('团队工具').click()
    await expect(page.getByRole('heading', { name: '团队工具' })).toBeVisible()
    await expect(button('添加工具')).toHaveCount(0)
    const download = page.waitForEvent('download')
    await button('下载 ' + title).click()
    const saved = await download
    expect(saved.suggestedFilename()).toBe(file.name)
    expect((await readFile(await saved.path())).equals(file.buffer)).toBe(true)
    await expect(page.getByText('工具已发布', { exact: true })).toHaveCount(0)
    await screenshot('catalog')
    await button('工具管理').click()
    await page.getByRole('tab', { name: '应用程序' }).click()
    await expect(table.locator('tbody tr')).toHaveCount(2)
    await page.getByLabel('搜索团队工具').fill('mpc-hc64')
    await expect(table.locator('tbody tr')).toHaveCount(1)
    await page.getByLabel('搜索团队工具').fill('不存在')
    await button('清空筛选').click()
    await button('工具排序').click()
    await button('文件从小到大').click()
    await expect(table.locator('tbody tr').first()).toContainText('接口调试配置')
    await button('查看 ' + title).click()
    await expect(dialog).toContainText('音画同步')
    await button('编辑工具').click()
    await dialog.getByLabel('版本', { exact: true }).fill('1.1.0')
    await page.getByLabel('选择工具文件').setInputFiles({ ...file, name: 'mpc-new.exe' })
    await button('保存修改').click()
    await expect(table.locator('tbody tr').first()).toContainText('mpc-new.exe')
    await expect(table).toContainText('1.1.0')
    expect(parts).toHaveLength(chunks * 2)
    expect(publishes).toHaveLength(2)
    expect(Math.max(...publishes)).toBeLessThan(toolChunkSize)
    for (const width of [1024, 921, 760, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(table).toBeVisible()
      expect(await page.locator('main, .tool-tabs, .tool-toolbar, .tool-scroll, .tool-scroll tr').evaluateAll(elements =>
        elements.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
      if (width === 390) await screenshot('mobile')
    }
    await button('删除 ' + title).click()
    await expect(dialog).toContainText('无法恢复')
    await button('取消').click()
    await button('删除 ' + title).click()
    await button('确认删除').click()
    await expect(table.locator('tbody tr')).toHaveCount(5)
    await expect(table).not.toContainText(title)
  } finally {
    await app.close()
  }
})

test('members use the team menu for files and external tools, outside the issue editor', async ({ page, browser }, info) => {
  const frontend = webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null })
  const app = await startService({ port: 0, filename: ':memory:', frontend })
  const url = app.url + '/team'
  const endpoint = url + '/api/tools'
  const member = await browser.newContext()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const title = '在线接口调试'
  const address = 'https://tools.example.org/api?lang=zh#request'
  const password = 'SibTrack-tool-test'
  try {
    const registered = await page.request.post(url + '/api/auth/register', {
      data: { login: 'owner', name: '周燕', password, project: '终端质量中心' },
    })
    const headers = { 'X-Sib-Actor': String((await registered.json()).member) }
    const invite = await page.request.post(url + '/api/admin/invites', { headers, data: { role: '观察员', project: 1 } })
    const response = await member.request.post(url + '/api/auth/register', {
      data: { login: 'viewer', name: '张宁', password, code: (await invite.json()).code },
    })
    expect(response.ok(), await response.text()).toBe(true)
    await seedFiles(page, endpoint, headers)
    const requests: string[] = []
    page.on('request', request => { if (request.url().startsWith(endpoint)) requests.push(request.url()) })
    await page.goto(url)
    await button('新建缺陷').click()
    await button('数据工具').click()
    const panel = page.getByRole('region', { name: '原始数据处理' })
    await expect(panel).toBeVisible()
    await expect(panel).not.toContainText('团队工具')
    expect(requests).toHaveLength(0)
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath('issue-data.png'), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await button('系统管理').click()
    await button('工具管理').click()
    await button('添加工具').click()
    const dialog = page.getByRole('dialog', { name: '添加工具' })
    await dialog.getByRole('button', { name: '外部链接' }).click()
    await dialog.getByLabel('工具名称').fill(title)
    await dialog.getByLabel('工具链接').fill('javascript:alert(1)')
    await expect(dialog.getByRole('alert')).toContainText('HTTP')
    await expect(button('发布链接')).toBeDisabled()
    await dialog.getByLabel('工具链接').fill(address)
    await dialog.getByLabel('工具说明').fill('在线发送请求，查看响应头和返回数据')
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath('publish-link.png'), animations: 'disabled' })
    await button('发布链接').click()
    await expect(button('编辑 ' + title)).toBeVisible()
    const view = await member.newPage()
    await view.goto(url)
    await view.getByRole('button', { name: '团队工具', exact: true }).click()
    await expect(view.getByRole('button', { name: /工具管理|添加工具|编辑 |删除 / })).toHaveCount(0)
    const open = view.getByRole('link', { name: '打开 ' + title })
    await expect(open).toHaveAttribute('href', address)
    await view.evaluate(() => document.fonts.ready)
    await view.mouse.move(0, 0)
    await view.screenshot({ path: info.outputPath('team-tools.png'), animations: 'disabled' })
    await member.route('https://tools.example.org/**', route => route.fulfill({ body: 'OK' }))
    const popup = view.waitForEvent('popup')
    await open.click()
    const target = await popup
    await expect(target).toHaveURL(address)
    expect(await target.evaluate(() => window.opener === null)).toBe(true)
    await target.close()
    const pending = view.waitForEvent('download')
    await view.getByRole('button', { name: '下载 设备驱动包' }).click()
    expect((await pending).suggestedFilename()).toBe('usb-drivers.zip')
    for (const width of [1024, 921, 760, 390, 320]) {
      await view.setViewportSize({ width, height: 844 })
      await expect(open).toBeVisible()
      expect(await view.locator('main, .tool-tabs, .tool-toolbar, .tool-scroll, .tool-scroll tr').evaluateAll(elements =>
        elements.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
      if (width === 390) await view.screenshot({ path: info.outputPath('member-mobile.png'), animations: 'disabled' })
    }
    await view.getByRole('tab', { name: '外部链接' }).click()
    await expect(view.locator('.tool-scroll tbody tr')).toHaveCount(1)
    await view.getByLabel('搜索团队工具').fill('tools.example')
    await expect(open).toBeVisible()
    await button('编辑 ' + title).click()
    await expect(page.getByLabel('工具链接')).toHaveValue(address)
    await button('上传文件').click()
    await expect(button('保存修改')).toBeDisabled()
    await page.getByLabel('选择工具文件').setInputFiles({ name: '示例.txt', mimeType: 'text/plain', buffer: Buffer.from('OK') })
    await button('保存修改').click()
    await expect(page.locator('.tool-scroll')).toContainText('示例.txt')
    await button('编辑 ' + title).click()
    await button('外部链接').click()
    await page.getByLabel('工具链接').fill(address)
    await button('保存修改').click()
    await expect(page.locator('.tool-scroll')).toContainText(address)
  } finally {
    await member.close()
    await app.close()
  }
})

test('multipart overhead and the replaced file count correctly at the 1 MiB boundary', async ({ page }) => {
  const frontend = webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null })
  const app = await startService({ port: 0, filename: ':memory:', frontend })
  const url = app.url + '/team'
  const endpoint = url + '/api/tools'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const select = (size: number) => page.getByLabel('选择工具文件').setInputFiles({
    name: size + '.txt', mimeType: 'text/plain', buffer: Buffer.alloc(size, 65),
  })
  try {
    await page.request.post(url + '/api/auth/register', {
      data: { login: 'owner', name: '周燕', password: 'SibTrack-tool-test', project: '终端质量中心' },
    })
    // Leave exactly one chunk free without storing 255 MiB of fixtures.
    const rows = Array.from({ length: 8 }, (_, i) => ({
      id: String(i), title: '工具' + i, filename: i + '.zip', publisher: '周燕', updated: 1,
      size: (toolLimits.total - toolChunkSize) / 8, version: '', description: '', url: '', rev: 1,
    }))
    await page.route(endpoint, route => route.fulfill({ json: rows }), { times: 1 })
    await page.goto(url)
    await button('系统管理').click()
    await button('工具管理').click()
    await button('添加工具').click()
    const bodies: number[] = []
    await page.route(endpoint + '**', route => {
      if (route.request().method() === 'POST') bodies.push(route.request().postDataBuffer()!.length)
      return route.continue()
    })
    await select(toolDirectLimit)
    await button('上传并发布').click()
    await button('编辑 ' + toolDirectLimit).click()
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toBeGreaterThan(toolDirectLimit)
    expect(bodies[0]).toBeLessThanOrEqual(toolChunkSize)
    await select(toolChunkSize + 1)
    await button('保存修改').click()
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('团队工具总容量不能超过 256 MB')
    expect(bodies).toHaveLength(1)
    await select(toolChunkSize)
    await button('保存修改').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('.tool-scroll')).toContainText(toolChunkSize + '.txt')
    expect(bodies).toHaveLength(3)
    expect(bodies[1]).toBe(toolChunkSize)
    expect(bodies[2]).toBeLessThan(toolChunkSize)
  } finally {
    await app.close()
  }
})

test('a tool quota error preserves the draft and never starts a second upload', async ({ page }) => {
  const frontend = webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null })
  const app = await startService({ port: 0, filename: ':memory:', frontend })
  const url = app.url + '/team'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  try {
    await page.request.post(url + '/api/auth/register', {
      data: { login: 'owner', name: '周燕', password: 'SibTrack-tool-test', project: '终端质量中心' },
    })
    await page.goto(url)
    await button('系统管理').click()
    await button('工具管理').click()
    await expect(button('添加工具')).toBeEnabled()
    await page.setViewportSize({ width: 320, height: 740 })
    const dataTransfer = await page.evaluateHandle(size => {
      const payload = new DataTransfer()
      payload.items.add(new File(['x'.repeat(size)], '日志.txt', { type: 'text/plain' }))
      return payload
    }, toolChunkSize + 1)
    const catalog = page.locator('.tool-catalog')
    await catalog.dispatchEvent('dragover', { dataTransfer })
    await expect(page.getByText('松开选择工具文件')).toBeVisible()
    await catalog.dispatchEvent('drop', { dataTransfer })
    await dataTransfer.dispose()
    await expect(page.getByLabel('工具名称')).toHaveValue('日志')
    await page.getByLabel('工具名称').fill('接口测试样例')
    const dialog = page.getByRole('dialog', { name: '添加工具' })
    const calls: string[] = []
    await page.route(url + '/api/tools**', route => {
      const path = new URL(route.request().url()).pathname
      calls.push(path)
      if (path.includes('/uploads/')) return route.continue()
      return route.fulfill({ status: 413, json: { message: '团队工具总容量不能超过 256 MB' } })
    })
    await button('上传并发布').click()
    await expect(dialog.getByRole('alert')).toContainText('团队工具总容量不能超过 256 MB')
    await expect(dialog.getByLabel('工具名称')).toHaveValue('接口测试样例')
    await expect(dialog).toContainText('日志.txt')
    await expect(button('上传并发布')).toBeEnabled()
    expect(calls).toEqual(['/team/api/tools/uploads/0', '/team/api/tools/uploads/' + toolChunkSize, '/team/api/tools'])
    expect(await dialog.locator('.tool-editor').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    page.once('dialog', confirmation => confirmation.dismiss())
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    page.once('dialog', confirmation => confirmation.accept())
    await button('取消').click()
    await expect(dialog).toHaveCount(0)
  } finally {
    await app.close()
  }
})
