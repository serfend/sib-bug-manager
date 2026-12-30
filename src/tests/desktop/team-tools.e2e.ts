import { _electron, expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'

test('only team tool links open an external site in the system browser', async ({ request }, info) => {
  const frontend = webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null })
  const service = await startService({ port: 0, filename: ':memory:', frontend })
  const executablePath = process.env.SIB_TEST_EXE
  const destination = 'https://tools.example.org/debug?q=1#request'
  try {
    const api = service.url + '/team/api/'
    const account = { login: 'owner', password: 'SibTrack-tool-test' }
    const registration = await request.post(api + 'auth/register', {
      data: { ...account, name: '管理员', project: '终端质量中心' },
    })
    const result = await request.post(api + 'tools', {
      headers: { 'X-Sib-Actor': String((await registration.json()).member) },
      multipart: { title: '在线调试', url: destination },
    })
    expect(result.status()).toBe(201)
    const app = await _electron.launch({
      executablePath,
      args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + info.outputPath('profile')],
      env: { ...process.env, SIB_SERVER_URL: service.url },
      timeout: 12000,
    })
    try {
      await app.evaluate(({ shell }) => {
        globalThis.externalLinks = []
        shell.openExternal = async url => { globalThis.externalLinks.push(url) }
      })
      const page = await app.firstWindow()
      await page.waitForURL('**/team')
      await page.context().request.post(api + 'auth/login', { data: account })
      await page.reload()
      await page.getByRole('button', { name: '团队工具', exact: true }).click()
      await page.evaluate(() => window.open('https://unrelated.example.org/', '_blank') && null)
      await page.getByRole('link', { name: '打开 在线调试' }).click()
      await expect.poll(() => app.evaluate(() => globalThis.externalLinks)).toEqual([destination])
      await expect(page).toHaveURL(service.url + '/team')
    } finally {
      await app.close()
    }
  } finally {
    await service.close()
  }
})
