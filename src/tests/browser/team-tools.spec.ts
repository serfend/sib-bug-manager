import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { toolChunkSize } from '../../shared/team-tools.mjs'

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
    await page.goto(url)
    await button('系统管理').click()
    await button('工具管理').click()
    await expect(table.locator('tbody tr')).toHaveCount(5)
    await button('上传工具').click()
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
    let parts = 0
    page.on('request', request => { if (request.url().startsWith(endpoint + '/uploads/')) parts++ })
    let rejected = false
    await page.route(endpoint, route => {
      if (rejected || route.request().method() !== 'POST') return route.continue()
      rejected = true
      return route.fulfill({ status: 413, contentType: 'text/html', body: '<h1>413</h1>' })
    })
    await button('上传并发布').click()
    await expect(dialog).toHaveCount(0)
    expect(parts).toBe(Math.ceil(file.buffer.length / toolChunkSize))
    await page.unroute(endpoint)
    await button('刷新工具列表').click()
    await expect(table.locator('tbody tr')).toHaveCount(6)
    const download = page.waitForEvent('download')
    await button('下载 ' + title).click()
    const saved = await download
    expect(saved.suggestedFilename()).toBe(file.name)
    expect((await readFile(await saved.path())).equals(file.buffer)).toBe(true)
    await expect(page.getByText('工具已发布', { exact: true })).toHaveCount(0)
    await screenshot('catalog')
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
    expect(parts).toBe(Math.ceil(file.buffer.length / toolChunkSize))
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
    await expect(button('上传工具')).toBeEnabled()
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
    const dialog = page.getByRole('dialog', { name: '上传工具' })
    const calls: string[] = []
    await page.route(url + '/api/tools**', route => {
      calls.push(route.request().url())
      return route.fulfill({ status: 413, json: { message: '团队工具总容量不能超过 256 MB' } })
    })
    await button('上传并发布').click()
    await expect(dialog.getByRole('alert')).toContainText('团队工具总容量不能超过 256 MB')
    await expect(dialog.getByLabel('工具名称')).toHaveValue('接口测试样例')
    await expect(dialog).toContainText('日志.txt')
    await expect(button('上传并发布')).toBeEnabled()
    expect(calls).toEqual([url + '/api/tools'])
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
