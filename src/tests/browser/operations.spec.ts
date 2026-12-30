import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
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
