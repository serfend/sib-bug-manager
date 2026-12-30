import { expect, test, type APIRequestContext } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startService } from '../../api/service.mjs'
import { sqliteLogs } from '../../api/logs/storage.mjs'
import { webFrontend } from '../../web/host.mjs'
import { chooseMember } from './member-picker'

const frontend = () => webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null })
const password = 'SibTrack-test-account'

test('system menu, audit filters, linked runtime output and member isolation', async ({ page, browser }, info) => {
  const service = await startService({ port: 0, filename: ':memory:', frontend: frontend(), mailKeyHex: 'invalid' })
  const other = await browser.newContext()
  const url = service.url + '/team'
  const post = async (client: APIRequestContext, path: string, data: object, status = 200) => {
    const response = await client.post(url + '/api/' + path, { data })
    expect(response.status()).toBe(status)
    return response.json()
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const tab = (name: string) => page.getByRole('tab', { name })
  const rows = page.locator('.log-row')
  const screenshot = async (name: string) => {
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
  }
  try {
    const { member: actor } = await post(page.request, 'auth/register', { login: 'owner', name: '周燕', password, project: '支付平台' })
    const { code } = await post(page.request, 'admin/invites', { project: 1, role: '开发工程师' })
    const { member } = await post(other.request, 'auth/register', { login: 'dev', name: '陈明', password, code })
    const { result: id } = await post(other.request, 'changes', { kind: 'create', project: 1, fields: { title: '退款状态未同步' } })
    await post(page.request, 'changes', { kind: 'watch', project: 1, targets: [{ id }], watch: true })
    await post(page.request, 'admin/invites', { project: 1, role: '测试工程师' })
    await post(other.request, 'changes', { kind: 'project', name: '移动端' }, 403)
    await post(page.request, 'changes', { kind: 'project', name: '移动端' })
    await post(page.request, 'changes', { kind: 'testPlan', action: 'create', project: 1, name: '回归测试' })
    await post(other.request, 'changes', { kind: 'comment', project: 1, targets: [{ id }], text: '已复现' })
    await page.setViewportSize({ width: 1440, height: 968 })
    await page.goto(url)
    await button('账号菜单').click()
    await expect(page.getByRole('dialog', { name: '账号菜单' })).not.toContainText(/系统更新|系统邮箱|工具管理/)
    await page.keyboard.press('Escape')
    await button('系统管理').click()
    await button('工具管理').click()
    await expect(page.getByRole('heading', { name: '工具管理' })).toBeVisible()
    await expect(button('工具管理')).toHaveAttribute('aria-current', 'page')
    await button('系统日志').click()
    await expect(rows).toHaveCount(10)
    await screenshot('business')
    await button('时间范围').click()
    const from = await page.evaluate(() => new Date(Date.now() - 86400000).toLocaleDateString('sv-SE'))
    await page.getByLabel('开始时间').fill(from + 'T08:30')
    await screenshot('business-range')
    await button('应用范围').click()
    await expect(button('时间范围')).toContainText(from + ' 08:30')
    await expect(rows).toHaveCount(10)
    await chooseMember(page, '操作人', '陈明')
    await expect(rows).toHaveCount(4)
    await page.getByLabel('操作结果').selectOption('failed')
    await expect(rows).toHaveCount(1)
    await rows.first().click()
    await expect(page.getByRole('dialog')).toContainText('HTTP 403')
    await screenshot('detail')
    await button('查看关联运维日志').click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('403')
    await button('清空筛选').click()
    await expect(rows.filter({ hasText: 'console.warn' })).toHaveCount(1)
    await screenshot('operations')
    await button('导出日志').click()
    await screenshot('operations-export')
    await page.keyboard.press('Escape')
    await tab('业务日志').click()
    await expect(button('时间范围')).toContainText(from + ' 08:30')
    await expect(rows).toHaveCount(1)
    await button('清空筛选').click()
    await page.getByLabel('搜索日志').fill('SIB-' + id)
    await expect(rows).toHaveCount(3)
    await page.getByLabel('搜索日志').fill('no-match')
    await expect(page.getByText('没有符合条件的日志')).toBeVisible()
    await page.getByLabel('搜索日志').clear()
    await expect(rows).toHaveCount(10)
    await button('时间范围').click()
    await page.getByLabel('开始时间').fill(from + 'T08:30')
    await button('应用范围').click()
    await expect(rows).toHaveCount(10)
    for (const width of [1280, 1024, 960, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 780 })
      if (width === 390) await screenshot('mobile')
      expect(await page.locator('.system-logs, .log-navigation, .log-filters, .log-body, .log-row, .log-range').evaluateAll(elements =>
        elements.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
      expect(await button('时间范围').evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
    }
    await button('时间范围').click()
    await screenshot('compact-range')
    await button('取消').click()
    await tab('运维日志').click()
    await expect(rows.filter({ hasText: 'console.warn' })).toHaveCount(1)
    expect(await page.locator('.log-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    const dev = await other.newPage()
    await dev.goto(url)
    await dev.getByRole('button', { name: '业务管理', exact: true }).click()
    await expect(dev.getByRole('button', { name: /用户管理|系统管理|系统日志|运维管理|工具管理|系统邮箱|系统更新/ })).toHaveCount(0)
    await dev.getByRole('button', { name: '账号菜单' }).click()
    await expect(dev.getByRole('button', { name: '工具下载' })).toBeVisible()
    expect(actor).not.toBe(member)
  } finally {
    await service.close()
    await other.close()
  }
})

test('custom local minutes, clipboard scopes and three download formats share an anchored log query', async ({ page }, info) => {
  const filename = info.outputPath('logs.sqlite')
  const service = await startService({ port: 0, filename, frontend: frontend() })
  const db = new DatabaseSync(filename + '.team')
  const logs = sqliteLogs(db)
  const url = service.url + '/team'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const rows = page.locator('.log-row')
  const exportFile = async (format: string, current = false) => {
    await button('导出日志').click()
    if (current) await button('当前页').click()
    const saving = page.waitForEvent('download')
    await page.getByRole('button', { name: new RegExp(format, 'i') }).click()
    const download = await saving
    expect(download.suggestedFilename()).toMatch(new RegExp('\\.' + format + '$'))
    return readFile(await download.path(), 'utf8')
  }
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  try {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: service.url })
    await page.request.post(url + '/api/auth/register', { data: { login: 'owner', name: '周燕', password, project: '客户端' } })
    const start = Math.floor(Date.now() / 60000) * 60000 - 86400000
    const record = { stream: 'operations', source: '服务', level: 'info', time: start }
    db.exec('BEGIN')
    logs.append({ ...record, time: start - 1, message: '区间之前' })
    for (let i = 1; i <= 502; i++) logs.append({ ...record, time: start + (i === 502 ? 59999 : 0), message: '批次 ' + i })
    logs.append({ ...record, time: start + 60000, message: '区间之后' })
    logs.append({ ...record, level: 'error', message: '另外的级别' })
    db.exec('COMMIT')
    await page.goto(url)
    const [minute, previous] = await page.evaluate(ms => [ms, ms - 60000].map(t =>
      new Date(t).toLocaleDateString('sv-SE') + 'T' + new Date(t).toTimeString().slice(0, 5)), start)
    await button('系统管理').click()
    await button('系统日志').click()
    await expect(rows).toHaveCount(1)
    expect(await exportFile('csv')).toContain('周燕')
    await page.getByRole('tab', { name: '运维日志' }).click()
    await page.getByLabel('日志级别').selectOption('info')
    await button('时间范围').click()
    await page.getByLabel('开始时间').fill(minute)
    await page.getByLabel('结束时间').fill(previous)
    await expect(button('应用范围')).toBeDisabled()
    await expect(page.getByRole('alert')).toContainText('开始时间不能晚于结束时间')
    await page.getByLabel('结束时间').fill(minute)
    await button('应用范围').click()
    await expect(page.getByText('共 502 条日志')).toBeVisible()
    await expect(rows.first()).toContainText('批次 502')
    await button('下一页').click()
    await expect(rows.first()).toContainText('批次 477')
    logs.append({ ...record, message: '查询后新增' })
    await button('复制日志').click()
    await page.screenshot({ path: info.outputPath('copy.png'), animations: 'disabled' })
    await page.getByRole('button', { name: /当前页/ }).click()
    await expect(page.getByText('已复制 25 条运维日志')).toBeVisible()
    const copied = (await clipboard()).trim().split(/\r?\n/)
    expect(copied).toHaveLength(25)
    expect(copied[0]).toContain('批次 477')
    const txt = await exportFile('txt', true)
    expect(txt.trim().split(/\r?\n/)).toEqual(copied)
    const data = JSON.parse(await exportFile('json'))
    expect(data.map((row: { message: string }) => row.message)).toEqual(Array.from({ length: 502 }, (_, i) => '批次 ' + (502 - i)))
    const csv = await exportFile('csv')
    expect(csv.split('\r\n')).toHaveLength(503)
    expect(csv).toContain('"日志内容"')
    await button('复制日志').click()
    await page.getByRole('button', { name: /全部筛选结果/ }).click()
    await expect(page.getByText('已复制 502 条运维日志')).toBeVisible()
    expect((await clipboard()).trim().split(/\r?\n/)).toHaveLength(502)
    let release!: () => void
    const paused = new Promise<void>(resolve => { release = resolve })
    await page.route('**/admin/logs?*batch=1', async route => {
      await paused
      await route.abort()
    }, { times: 1 })
    await button('导出日志').click()
    const pending = page.waitForRequest('**/admin/logs?*batch=1')
    await page.getByRole('button', { name: /JSON/ }).click()
    await pending
    await button('取消').click()
    release()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(button('导出日志')).toBeEnabled()
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw Error('Denied') } } })
    })
    await rows.first().click()
    await page.getByRole('dialog').getByRole('button', { name: '复制日志' }).click()
    const manual = page.getByLabel('日志文本')
    await expect(manual).toHaveValue(/批次 477/)
    await expect(manual).toBeFocused()
    expect(await manual.evaluate((el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart === el.value.length)).toBe(true)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await button('时间范围').click()
    await button('近 1 小时').click()
    await expect(rows.filter({ hasText: '服务已启动' })).toHaveCount(1)
    await expect(rows.filter({ hasText: '批次' })).toHaveCount(0)
    await page.getByLabel('搜索日志').fill('批次')
    await expect(page.getByText('没有符合条件的日志')).toBeVisible()
    await expect(button('复制日志')).toBeDisabled()
    await expect(button('导出日志')).toBeDisabled()
  } finally {
    db.close()
    await service.close()
  }
})

test('refresh recovers from errors, follows live entries and pauses on older pages', async ({ page }) => {
  const service = await startService({ port: 0, filename: ':memory:', frontend: frontend() })
  const url = service.url + '/team'
  try {
    await page.request.post(url + '/api/auth/register', { data: { login: 'owner', name: '周燕', password, project: '客户端' } })
    const change = () => page.request.post(url + '/api/changes', { data: { kind: 'seen' } })
    for (let i = 0; i < 25; i++) await change()
    await page.clock.install()
    await page.route('**/admin/logs?*', route => route.fulfill({ status: 503 }), { times: 1 })
    await page.goto(url)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('系统管理').click()
    await button('系统日志').click()
    await button('重新加载').click()
    await expect(page.getByText('共 26 条日志')).toBeVisible()
    const live = page.getByRole('switch', { name: '自动刷新' })
    await live.check()
    await expect(page.getByText('共 26 条日志')).toBeVisible()
    await change()
    await page.clock.fastForward(10500)
    await expect(page.getByText('共 27 条日志')).toBeVisible()
    await button('下一页').click()
    await expect(live).not.toBeChecked()
    await expect(page.locator('.log-row')).toHaveCount(2)
    await change()
    await button('上一页').click()
    await expect(page.getByText('共 27 条日志')).toBeVisible()
    await button('刷新日志').click()
    await expect(page.getByText('共 28 条日志')).toBeVisible()
  } finally {
    await service.close()
  }
})

test('the founder can inspect logs and tools before creating projects', async ({ page }) => {
  const service = await startService({ port: 0, filename: ':memory:', frontend: frontend() })
  const url = service.url + '/team'
  try {
    await page.request.post(url + '/api/auth/register', { data: { login: 'owner', name: '周燕', password } })
    await page.goto(url)
    for (const name of ['工具管理', '系统日志']) {
      await page.getByRole('button', { name: '系统管理' }).click()
      await page.getByRole('button', { name }).click()
      const dialog = page.getByRole('dialog', { name })
      await expect(dialog).toContainText(name === '系统日志' ? '注册并登录' : '团队工具')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    }
  } finally {
    await service.close()
  }
})
