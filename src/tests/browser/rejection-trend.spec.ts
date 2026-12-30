import { expect, test } from '@playwright/test'
import { fixtureStore } from '../fixtures/store.mjs'

test('daily flow counts each verification rejection without changing end-of-day stock', async ({ page }) => {
  const store = fixtureStore()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  try {
    const actor = store.getMembers()[0]
    const id = store.mutate({ kind: 'create', actor: actor.id, project: 1, fields: { title: '重复验证' } })
    await page.route('**/team/api/**', (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: actor.id } })
      if (path.endsWith('/events')) return route.fulfill({ status: 204 })
      if (path.endsWith('/sync')) {
        return route.fulfill({ json: { type: 'reset', cursor: 'trend', ...store.snapshot(actor) } })
      }
      if (path.endsWith('/changes')) {
        return route.fulfill({ json: { result: store.mutate(request.postDataJSON()) } })
      }
      return route.abort()
    })

    await page.goto('/#' + id)
    await button('开始处理').click()
    for (let i = 0; i < 2; i++) {
      await button('提交验证').click()
      await button('退回').click()
      await expect(page.locator('.flow')).toContainText('处理中')
    }
    await button('关闭').click()
    await button('质量分析').click()
    await button('统计分析').click()
    await button('近 7 天').click()
    await expect(page.locator('.sa-summary div').filter({ hasText: '验证退回' }).locator('dd')).toHaveText('2')

    const legend = page.locator('.sa-legend span')
    const lines = page.locator('.sa-plot polyline')
    const slider = page.getByRole('slider', { name: '趋势日期' })
    const tip = page.getByRole('tooltip')
    await expect(legend).toHaveText(['新增', '关闭', '重开', '验证退回'])
    await expect(lines).toHaveCount(4)
    const heights = await lines.last().evaluate((line: SVGPolylineElement) => Array.from(line.points, (p) => p.y))
    expect(heights).toHaveLength(7)
    expect(heights[6]).toBeLessThan(heights[5])

    await page.setViewportSize({ width: 320, height: 740 })
    await slider.hover()
    await expect(legend.last()).toBeInViewport({ ratio: 1 })
    await expect(tip).toBeInViewport({ ratio: 1 })
    await expect(tip.locator('span').last()).toHaveText('验证退回0')
    await slider.press('End')
    await expect(slider).toHaveAttribute('aria-valuetext', /，新增 1，关闭 0，重开 0，验证退回 2$/)
    await expect(tip.locator('span').last()).toHaveText('验证退回2')
    await slider.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuetext', /，验证退回 0$/)

    await button('日末存量').click()
    await expect(lines).toHaveCount(5)
    await expect(legend).toHaveText(['待处理', '处理中', '待验证', '已关闭', '挂起'])
    await slider.press('End')
    await expect(slider).toHaveAttribute('aria-valuetext', /，待处理 0，处理中 1，待验证 0，已关闭 0，挂起 0$/)
  } finally {
    store.close()
  }
})
