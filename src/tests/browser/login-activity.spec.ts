import { expect, test, type Page } from '@playwright/test'
import { api, login, password } from './account'
import { apiHost } from './hosts'
import { localDay } from '../../web/client/features/today/tasks.mjs'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const desktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/144.0.0.0 Safari/537.36'
const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/18.4 Mobile/15E148 Safari/604.1'
const tablet = 'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 Version/17.6 Mobile/15E148 Safari/604.1'

test('login overview, history filters and remote sign-out on desktop and mobile', async ({ page, browser }, info) => {
  await login(page)
  const { code } = await (await page.request.post(api + 'admin/invites',
    { data: { project: 1, role: '开发工程师' } })).json()
  const data = { login: 'login-activity', password }
  const registered = await page.request.post(api + 'auth/register', {
    headers: { 'user-agent': desktop }, data: { ...data, name: '陈亦宁', code },
  })
  expect(registered.ok()).toBeTruthy()
  const peer = await browser.newPage({ userAgent: phone })
  const pad = await browser.newPage({ userAgent: tablet })
  try {
    expect((await peer.request.post(api + 'auth/login', { data: { ...data, password: 'wrong' } })).status()).toBe(401)
    for (const device of [peer, pad]) {
      expect((await device.request.post(api + 'auth/login', { data })).ok()).toBeTruthy()
      await device.goto(apiHost)
      await expect(device.locator('.account')).toBeVisible()
    }
    await page.goto('/#profile')
    const capture = async (name: string) => {
      await page.mouse.move(0, 0)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
    }
    await expect(button(page, '登录')).toBeVisible()
    await capture('entry')
    await button(page, '登录').click()
    await expect(page).toHaveURL(/#profile\/login$/)
    const rows = page.locator('.login-table tbody tr')
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).toContainText('当前设备')
    await expect(rows.first()).toContainText('Chrome 144')
    await expect(rows.filter({ hasText: 'iOS 18' })).toHaveCount(1)
    await capture('devices')
    await page.route('**/team/api/auth/devices?*', route => route.abort(), { times: 1 })
    await button(page, '刷新已登录设备').click()
    await expect(page.getByText('登录信息加载失败')).toBeVisible()
    await button(page, '重新加载').click()
    await expect(rows).toHaveCount(3)
    await page.reload()
    await expect(rows).toHaveCount(3)
    await button(page, '登录记录').click()
    await expect(rows).toHaveCount(4)
    await capture('history')
    await button(page, '登录结果').click()
    await button(page, '登录失败').click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('失败')
    await button(page, '登录时间范围').click()
    await page.getByLabel('开始日期').fill(localDay(new Date(Date.now() - 5 * 86400000)))
    await page.getByLabel('结束日期').fill(localDay(new Date(Date.now() - 3 * 86400000)))
    await button(page, '应用日期').click()
    await expect(page.getByText('此时间范围内没有匹配的登录记录')).toBeVisible()
    await button(page, '重置筛选').click()
    await expect(rows).toHaveCount(4)
    await button(page, '返回个人主页').click()
    await button(page, '失败记录').click()
    await expect(rows).toHaveCount(1)
    await button(page, '已登录设备').click()
    await expect(rows).toHaveCount(3)
    for (const width of [320, 390, 691, 768, 921, 1001, 1200, 1280, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      for (const el of ['main', '.login-activity', '.topbar'])
        expect(await page.locator(el).evaluate(item => item.scrollWidth - item.clientWidth)).toBe(0)
      if (width === 390) await capture('mobile')
    }
    await button(page, '下线全部设备').click()
    await expect(page.getByRole('dialog')).toContainText('包括当前设备')
    await page.keyboard.press('Escape')
    await rows.filter({ hasText: 'iOS 18' }).getByRole('button').click()
    await capture('confirm')
    await button(page, '确认退出登录').click()
    await expect(rows).toHaveCount(2)
    await expect(peer.locator('h1')).toHaveText('登录团队空间')
    await button(page, '下线其他设备').click()
    await button(page, '确认下线其他设备').click()
    await expect(rows).toHaveCount(1)
    await expect(button(page, '下线其他设备')).toBeDisabled()
    await expect(pad.locator('h1')).toHaveText('登录团队空间')
    await button(page, '下线全部设备').click()
    await button(page, '确认下线全部设备').click()
    await expect(page.locator('h1')).toHaveText('登录团队空间')
  } finally {
    await peer.close()
    await pad.close()
  }
})
