import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => {
    // Native AbortSignal deadlines don't advance with Playwright's clock.
    AbortSignal.timeout = (ms) => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), ms)
      return controller.signal
    }
  })
})

test('a stalled startup check retries automatically and recovers first-team setup', async ({ page }) => {
  const gate = Promise.withResolvers<void>()
  let checks = 0
  await page.route('**/team/api/auth/status', async (route) => {
    if (++checks === 1) await gate.promise
    return route.fulfill({ json: { initialized: false, setupKey: true } })
  })
  try {
    await page.goto('/')
    await expect.poll(() => checks).toBe(1)
    await page.clock.fastForward(10000)
    await expect(page.getByText('连接中断，正在重试…')).toBeVisible()
    expect(checks).toBe(1)
    await page.clock.fastForward(4000)
    await expect(page.getByRole('heading')).toHaveText('创建团队空间')
    await expect(page.getByLabel('初始化密钥')).toBeEditable()
  } finally {
    gate.resolve()
  }
})

test('a stalled login unlocks without resubmitting and supports a keyboard retry', async ({ page }) => {
  const gate = Promise.withResolvers<void>()
  let attempts = 0
  await page.route('**/team/api/auth/status', (route) => route.fulfill({ json: { initialized: true } }))
  await page.route('**/team/api/auth/login', async (route) => {
    if (++attempts === 1) await gate.promise
    return route.fulfill({ status: 401, json: { message: '账号或密码不正确' } })
  })
  try {
    await page.goto('/')
    const password = page.getByLabel('密码', { exact: true })
    await page.getByLabel('登录账号').fill('tester')
    await password.fill('mock-password')
    await password.press('Enter')
    await expect.poll(() => attempts).toBe(1)
    await page.clock.fastForward(20000)
    await expect(page.getByRole('alert')).toHaveText('连接超时，请稍后重试')
    await expect(password).toBeFocused()
    await expect(password).toHaveValue('mock-password')
    expect(attempts).toBe(1)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert')).toHaveText('账号或密码不正确')
    await expect(password).toBeFocused()
    await page.keyboard.type('new-password')
    await expect(password).toHaveValue('new-password')
    await expect(page.getByRole('alert')).toBeHidden()
    expect(attempts).toBe(2)
  } finally {
    gate.resolve()
  }
})

for (const mode of ['expired session', 'invite']) {
  test(`a stalled login check can reconnect after ${mode}`, async ({ page }) => {
    const invite = mode === 'invite'
    const gate = Promise.withResolvers<void>()
    let checks = 0
    await page.route('**/team/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('/events')) return route.fulfill({ status: 204 })
      if (path.endsWith('/sync')) return route.fulfill({ status: 401, json: {} })
      if (!path.endsWith('/auth/status')) return route.abort()
      checks++
      if (!invite && checks === 1) return route.fulfill({ json: { initialized: true, member: 1 } })
      await gate.promise
      return route.fulfill({ json: { initialized: true } })
    })

    const url = invite ? '/team#invite=from-link' : '/'
    try {
      await page.goto(url)
      await expect.poll(() => checks).toBe(invite ? 1 : 2)
      await expect(page.getByText('正在连接团队空间…')).toBeVisible()
      await page.clock.fastForward(10000)
      await expect(page.getByRole('alert')).toHaveText('无法连接工作空间')
    } finally {
      gate.resolve()
    }
    await page.getByRole('button', { name: '重新连接' }).click()
    await expect(page.getByRole('heading')).toHaveText(invite ? '加入团队' : '登录团队空间')
    expect(checks).toBe(invite ? 2 : 3)
    await expect(page).toHaveURL(url)
    if (invite) await expect(page.locator('input[name="code"]')).toHaveValue('from-link')
  })
}
