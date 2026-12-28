import { expect, test } from '@playwright/test'

for (const mode of ['login', 'invite', 'setup']) {
  test(`${mode} locks the submitted identity and allows an in-place retry`, async ({ page }) => {
    const first = mode === 'setup'
    const invite = mode === 'invite'
    const fields: Record<string, string> = { login: 'tester', password: 'mock-login-password' }
    if (invite || first) fields.name = '吴丽'
    if (invite) fields.code = 'from-link'
    if (first) {
      fields.project = '客户端'
      fields.key = 'mock-setup-key'
    }

    const endpoint = mode === 'login' ? '/auth/login' : '/auth/register'
    const attempts: object[] = []
    const failure = Promise.withResolvers<void>()
    const success = Promise.withResolvers<void>()
    const snapshot = Promise.withResolvers<void>()
    let checks = 0
    let syncing = false
    let loads = 0
    page.on('load', () => loads++)
    await page.route('**/team/api/**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path.endsWith('/auth/status')) {
        checks++
        return route.fulfill({ json: { initialized: !first, setupKey: first, member: invite ? 2 : undefined } })
      }
      if (path.endsWith('/events')) return route.fulfill({ status: 204 })
      if (path.endsWith('/sync')) {
        syncing = true
        await snapshot.promise
        return route.fulfill({
          json: {
            type: 'reset', cursor: 'ready', actor: 1, issues: [], seen: {},
            members: [{ id: 1, name: '吴丽', role: '项目管理员', projects: [1] }],
            projects: [{ id: 1, name: '客户端' }],
          },
        })
      }
      if (request.method() !== 'POST' || !path.endsWith(endpoint)) return route.abort()
      attempts.push(request.postDataJSON())
      if (attempts.length === 1) {
        await failure.promise
        return route.fulfill({ status: 400, json: { message: '请核对信息' } })
      }
      await success.promise
      return route.fulfill({ json: { member: 1 } })
    })

    const url = invite ? '/team#invite=from-link' : '/team#42'
    await page.goto(url)
    const heading = first ? '创建团队空间' : invite ? '加入团队' : '登录团队空间'
    const form = page.locator('form')
    const input = (name: string) => form.locator(`input[name="${name}"]`)
    const submit = form.locator('button[type="submit"]')
    const toggle = page.getByRole('button', { name: invite ? '已有账号，去登录' : '使用邀请码加入' })
    const error = form.getByRole('alert')
    await expect(page.getByRole('heading')).toHaveText(heading)
    await expect(input(first ? 'key' : invite ? 'name' : 'login')).toBeFocused()
    for (const [name, value] of Object.entries(fields)) {
      if (name === 'code') await expect(input(name)).toHaveValue(value)
      else await input(name).fill(value)
    }

    try {
      const password = input('password')
      await password.focus()
      await form.getByRole('button', { name: '显示密码' }).click()
      await expect(password).toHaveAttribute('type', 'text')
      await expect(password).toBeFocused()
      await form.evaluate((form: HTMLFormElement) => {
        form.requestSubmit()
        form.requestSubmit()
        document.querySelector<HTMLButtonElement>('.sign-actions button')?.click()
      })
      await expect.poll(() => attempts).toEqual([fields])
      await expect(submit).toBeDisabled()
      await expect(submit).toHaveAttribute('aria-busy', 'true')
      await expect(password).toHaveAttribute('type', 'password')
      await expect(form.getByRole('button', { name: '显示密码' })).toBeDisabled()
      if (first) await expect(page.locator('.sign-actions')).toHaveCount(0)
      else await expect(toggle).toBeDisabled()
      for (const name of Object.keys(fields)) await expect(input(name)).toBeDisabled()

      failure.resolve()
      await expect(error).toHaveText('请核对信息')
      await expect(page.getByRole('heading')).toHaveText(heading)
      await expect(page).toHaveURL(url)
      await expect(submit).toBeEnabled()
      if (!first) await expect(toggle).toBeEnabled()
      for (const [name, value] of Object.entries(fields)) {
        await expect(input(name)).toBeEditable()
        await expect(input(name)).toHaveValue(value)
      }

      if (invite) await input('code').fill(new URL('/team#invite=corrected', page.url()).href)
      else await input('login').fill(' corrected ')
      await expect(error).toBeHidden()
      await password.press('Enter')
      const corrected = invite ? { code: 'corrected' } : { login: 'corrected' }
      await expect.poll(() => attempts).toEqual([fields, { ...fields, ...corrected }])
      await expect(error).toBeHidden()
      await expect(submit).toBeDisabled()
      expect(syncing).toBe(false)
      success.resolve()
      await expect.poll(() => syncing).toBe(true)
      await expect(submit).toHaveText('正在进入工作空间…')
      await expect(submit).toBeDisabled()
      await expect(page.locator('.splash')).toHaveCount(0)
      snapshot.resolve()
      await expect(page.locator('.crumbs')).toContainText('客户端')
      await expect(page).toHaveURL(invite ? '/team' : url)
      expect(checks).toBe(1)
      expect(loads).toBe(1)
      expect(attempts).toHaveLength(2)
    } finally {
      failure.resolve()
      success.resolve()
      snapshot.resolve()
    }
  })
}
