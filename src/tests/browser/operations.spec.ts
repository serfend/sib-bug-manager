import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHistory, hour, sqliteHistory } from '../../api/monitor/history.mjs'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'

const frontend = () => webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null })
const password = 'SibTrack-test-account'

test('only admins can inspect the service host, including before the first project', async ({ page, browser }) => {
  const service = await startService({ port: 0, filename: ':memory:', frontend: frontend() })
  const url = service.url + '/team'
  const api = url + '/api/admin/resources'
  const other = await browser.newContext()
  try {
    expect((await page.request.get(api)).status()).toBe(401)
    await page.request.post(url + '/api/auth/register', { data: { login: 'owner', name: '周燕', password } })
    expect((await page.request.get(api + '?minutes=0')).status()).toBe(400)
    expect((await page.request.get(api, { headers: { 'X-Sib-Actor': '1' } })).status()).toBe(409)
    const snapshot = await (await page.request.get(api)).json()
    expect(snapshot.latest.memoryTotal).toBeGreaterThan(0)
    expect(snapshot.latest.diskTotal).toBeGreaterThan(0)
    expect(snapshot.latest.loads.length).toBeGreaterThan(0)
    expect(snapshot.points.length).toBeGreaterThan(0)
    await page.goto(url)
    await page.getByRole('button', { name: '系统管理', exact: true }).click()
    await page.getByRole('button', { name: '运维管理', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '运维管理' })
    await expect(dialog).toContainText('服务主机')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await page.request.post(url + '/api/changes', { data: { kind: 'project', name: '客户端' } })
    const invite = await page.request.post(url + '/api/admin/invites', { data: { project: 1, role: '开发工程师' } })
    const { code } = await invite.json()
    const registration = await other.request.post(url + '/api/auth/register', { data: { login: 'dev', name: '陈明', password, code } })
    expect(registration.ok()).toBe(true)
    expect((await other.request.get(api)).status()).toBe(403)
    const member = await other.newPage()
    await member.goto(url)
    await expect(member.getByRole('button', { name: '账号菜单' })).toBeVisible()
    await expect(member.getByRole('button', { name: /系统管理|运维管理/ })).toHaveCount(0)
  } finally {
    await other.close()
    await service.close()
  }
})

test('resource trends recover, pause, inspect together and fit narrow screens', async ({ page }) => {
  const service = await startService({ port: 0, filename: ':memory:', frontend: frontend() })
  const url = service.url + '/team'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  let requests = 0
  try {
    await page.request.post(url + '/api/auth/register', { data: { login: 'owner', name: '周燕', password, project: '支付平台' } })
    await page.clock.install()
    await page.route('**/admin/resources?*', async route => {
      if (++requests === 1) return route.fulfill({ status: 503 })
      const response = await route.fetch()
      const data = await response.json()
      const avg = { cpu: 27, service: 1.54, memory: 72, disk: 94, read: 50000, write: 20100, receive: 44500, send: 55500 }
      data.latest.values = avg
      data.points = [1, 2, 3].map(i => ({ time: i * data.step, avg: { ...avg, cpu: i * 9 }, peak: { ...avg, cpu: i * 12 } }))
      data.summary = { avg, peak: data.points[2].peak, peakAt: { cpu: 3 * data.step, service: data.step } }
      await route.fulfill({ response, json: data })
    })
    await page.goto(url)
    await button('系统管理').click()
    await button('运维管理').click()
    await expect(button('运维管理')).toHaveAttribute('aria-current', 'page')
    await button('重新加载').click()
    await expect(page.locator('.ops-chart')).toHaveCount(4)
    await expect(page.locator('.ops-meter').nth(2)).toContainText('偏高')
    await button('暂停刷新').click()
    await page.clock.fastForward(11000)
    expect(requests).toBe(2)
    await button('继续刷新').click()
    await expect.poll(() => requests).toBe(3)
    await button('1 小时').click()
    await page.getByLabel('统计口径').selectOption('peak')
    await expect(button('主机')).toContainText('36.0%')
    const cpu = page.getByRole('slider', { name: 'CPU 使用率采样时间' })
    await cpu.press('Home')
    await expect(page.locator('.ops-cursor')).toHaveCount(4)
    await expect(button('主机')).toContainText('12.0%')
    await cpu.press('Escape')
    await button('放大CPU 使用率').click()
    await expect(page.locator('.ops-chart')).toHaveCount(1)
    await button('服务进程').click()
    await expect(page.locator('.ops-series')).toHaveCount(1)
    await page.getByLabel('统计口径').selectOption('avg')
    await button('定位主机峰值').click()
    await expect(page.getByLabel('统计口径')).toHaveValue('peak')
    await expect(button('主机')).toContainText('36.0%')
    await button('还原CPU 使用率').click()
    await page.locator('.ops-cores summary').click()
    for (const width of [1280, 1024, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 820 })
      expect(await page.locator('.operations, .ops-chart, .ops-tools, .ops-meter, .ops-legend, .ops-cores')
        .evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className))).toEqual([])
    }
  } finally {
    await service.close()
  }
})

test('resource details locate the peak bucket and export the selected data without filling gaps', async ({ page }) => {
  const service = await startService({ port: 0, filename: ':memory:', frontend: frontend() })
  const url = service.url + '/team'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  async function csv(name: string) {
    const saving = page.waitForEvent('download')
    await button(name).click()
    const download = await saving
    const text = await readFile(await download.path(), 'utf8')
    return { name: download.suggestedFilename(), rows: text.split('\r\n') }
  }
  try {
    await page.request.post(url + '/api/auth/register', { data: { login: 'owner', name: '周燕', password, project: '支付平台' } })
    await page.route('**/admin/resources?*', async route => {
      const response = await route.fetch()
      const data = await response.json()
      const values = { cpu: 27, service: 0, memory: 72, disk: 94, read: null, write: null, receive: 0, send: 10 }
      const start = Math.floor(Date.now() / data.step) * data.step - 3 * data.step
      data.latest.values = values
      data.count = 9
      data.points = [0, 1, 2].map(i => ({
        from: start + i * data.step + 1000, time: start + (i + 1) * data.step - 1000,
        avg: { ...values, cpu: [12, 51, 27][i] }, peak: { ...values, cpu: [14, 97, 32][i] },
      }))
      data.summary = {
        avg: { ...values, cpu: 30 }, peak: data.points[1].peak,
        peakAt: { ...data.summary.peakAt, cpu: data.points[1].from + 5000, read: null, write: null },
      }
      await route.fulfill({ response, json: data })
    })
    await page.goto(url)
    await button('系统管理').click()
    await button('运维管理').click()
    await button('暂停刷新').click()
    await button('1 小时').click()
    await expect(button('主机')).toContainText('27.0%')
    const averages = await csv('导出资源趋势')
    expect(averages.name).toContain('20秒分段均值')
    expect(averages.rows).toHaveLength(4)
    expect(averages.rows[0]).toContain('硬盘读取 (B/s)')
    expect(averages.rows[2]).toContain('"51","0","72","94","","","0","10"')
    await page.getByRole('tab', { name: '指标明细' }).click()
    const table = page.getByRole('table', { name: '时段统计' })
    await expect(table.getByRole('row')).toHaveCount(9)
    const cpuRow = table.getByRole('row', { name: /主机 CPU/ })
    await expect(cpuRow).toContainText('97.0%')
    await expect(button('定位读取峰值')).toHaveCount(0)
    const details = await csv('导出指标明细')
    expect(details.rows).toHaveLength(9)
    expect(details.rows[1]).toContain('"27","30","97"')
    for (const width of [820, 390, 320]) {
      await page.setViewportSize({ width, height: 840 })
      const cells = await cpuRow.locator('[data-label]').evaluateAll(els => els.map(el => el.getBoundingClientRect().top))
      expect(new Set(cells).size).toBe(1)
      expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await button('定位主机峰值').click()
    await expect(page.getByLabel('统计口径')).toHaveValue('peak')
    await expect(page.getByRole('slider', { name: 'CPU 使用率采样时间' })).toHaveAttribute('aria-valuenow', '1')
    await expect(button('主机')).toContainText('97.0%')
    await expect(page.locator('.ops-pin time')).toContainText('至')
    await button('上一个采样点').click()
    await expect(button('主机')).toContainText('14.0%')
    await expect(button('上一个采样点')).toBeDisabled()
    await button('下一个采样点').click()
    const peaks = await csv('导出资源趋势')
    expect(peaks.name).toContain('20秒分段峰值')
    expect(peaks.rows[2]).toContain('"97","0","72","94","","","0","10"')
    await button('取消定位').click()
    await expect(page.locator('.ops-status')).toHaveText('已暂停')
  } finally {
    await service.close()
  }
})

test('pausing freezes an in-flight refresh but permits a manual reload', async ({ page }) => {
  const service = await startService({ port: 0, filename: ':memory:', frontend: frontend() })
  const url = service.url + '/team'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const gate = Promise.withResolvers<void>()
  let calls = 0
  try {
    await page.request.post(url + '/api/auth/register', { data: { login: 'owner', name: '周燕', password, project: '支付平台' } })
    await page.clock.install()
    await page.route('**/admin/resources?*', async route => {
      const call = ++calls
      const response = await route.fetch()
      const data = await response.json()
      data.latest.values.cpu = 10 * call
      if (call === 2) await gate.promise
      await route.fulfill({ response, json: data })
    })
    await page.goto(url)
    await button('系统管理').click()
    await button('运维管理').click()
    const value = page.locator('.ops-value').first()
    await expect(value).toContainText('10.0')
    await page.clock.fastForward(5500)
    await expect.poll(() => calls).toBe(2)
    await button('暂停刷新').click()
    await expect(button('刷新指标')).toBeEnabled()
    gate.resolve()
    await page.clock.fastForward(11000)
    await expect(value).toContainText('10.0')
    await button('刷新指标').click()
    await expect(value).toContainText('30.0')
    await expect(page.locator('.ops-status')).toHaveText('已暂停')
  } finally {
    gate.resolve()
    await service.close()
  }
})

test('7, 15 and 90 day ranges show archived values, dated peaks and matching exports', async ({ page }, info) => {
  const filename = info.outputPath('monitor.sqlite')
  const db = new DatabaseSync(filename + '.team')
  try {
    const history = createHistory(sqliteHistory(db))
    const now = Date.now()
    for (const days of [80, 12, 6]) {
      history.append({ time: now - days * 24 * hour, values: { cpu: days, service: 0, send: 1e10 * days } })
    }
    await history.close()
  } finally {
    db.close()
  }
  const service = await startService({ port: 0, filename, frontend: frontend() })
  const url = service.url + '/team'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  try {
    await page.request.post(url + '/api/auth/register', { data: { login: 'owner', name: '周燕', password, project: '支付平台' } })
    await page.goto(url)
    await button('系统管理').click()
    await button('运维管理').click()
    await button('暂停刷新').click()
    for (const [days, hours, index] of [[7, 1, 1], [15, 2, 2], [90, 12, 3]]) {
      await button(days + ' 天').click()
      await expect(page.locator('.ops-tools small')).toContainText(hours + ' 小时分段')
      await expect(page.getByRole('slider', { name: '网络流量采样时间' })).toHaveAttribute('aria-valuemax', String(index))
      await expect(page.locator('.ops-plot time').first()).toContainText(/\d\d\/\d\d/)
    }
    await page.getByRole('tab', { name: '指标明细' }).click()
    await expect(button('定位发送峰值')).toContainText(/\d\d\/\d\d \d\d:/)
    await button('定位发送峰值').click()
    await expect(page.locator('.ops-pin time')).toContainText(/\d\d\/\d\d/)
    await expect(page.getByLabel('统计口径')).toHaveValue('peak')
    await expect(button('上一个采样点')).toBeDisabled()
    const saving = page.waitForEvent('download')
    await button('导出资源趋势').click()
    expect((await saving).suggestedFilename()).toContain('90天')
    for (const width of [1440, 1280, 1024, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      expect(await page.locator('.operations, .ops-tools, .ops-pin, .ops-stats, .ops-tools .switcher')
        .evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className))).toEqual([])
    }
  } finally {
    await service.close()
  }
})
