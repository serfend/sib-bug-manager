import { expect, test } from '@playwright/test'
import { generateKeyPairSync } from 'node:crypto'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { buildHotPackage } from '../../tools/hot-release.mjs'

test('admin reviews a release, switches without discarding an open draft, and restores the built-in UI', async ({ page }, info) => {
  const root = info.outputPath('release')
  const dist = join(root, 'dist')
  cpSync(process.env.SIB_TEST_WEB_DIST || resolve('dist'), dist, { recursive: true })
  const key = generateKeyPairSync('ed25519').privateKey
  const original = buildHotPackage(root, '2.0.0', { dist, key })
  const candidate = join(root, 'candidate')
  cpSync(dist, candidate, { recursive: true })
  const index = join(candidate, 'index.html')
  writeFileSync(index, readFileSync(index, 'utf8').replace('</title>', ' 2.0.1</title>'))
  const update = buildHotPackage(root, '2.0.1', { dist: candidate, key })
  const service = await startService({
    port: 0, filename: ':memory:', frontend: webFrontend(undefined, { dist, storage: join(root, 'storage') }),
  })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await button('账号菜单').click()
    await page.getByText('系统更新', { exact: true }).click()
  }
  try {
    const url = service.url + '/team'
    await page.request.post(url + '/api/auth/register', {
      data: { login: 'owner', password: 'SibTrack-test-account', name: '林青', project: '客户端' },
    })
    await page.goto(url)
    await open()
    const input = page.getByLabel('热更新包', { exact: true })
    await input.setInputFiles(join(root, original))
    await expect(page.getByText('无法热更新，当前版本未变')).toBeVisible()
    await expect(button('确认应用')).toHaveCount(0)
    await page.setViewportSize({ width: 360, height: 740 })
    await page.screenshot({ path: info.outputPath('blocked.png') })
    expect(await page.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.setViewportSize({ width: 1280, height: 820 })
    await input.setInputFiles(join(root, update))
    await expect(page.getByText('签名和兼容性检查通过')).toBeVisible()
    await page.screenshot({ path: info.outputPath('review.png') })
    const other = await page.context().newPage()
    await other.addInitScript(() => { Object.assign(window, { sibDesktop: {} }) })
    await other.goto(url)
    await expect(other.getByText(/已暂停系统通知/)).toBeVisible()
    await other.getByRole('button', { name: '新建缺陷' }).click()
    const draft = other.getByPlaceholder('简要描述遇到的问题')
    await draft.fill('保留我的草稿')
    await button('确认应用').click()
    await expect(button('立即刷新')).toBeVisible()
    await other.bringToFront()
    await other.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(other.getByText(/网页已切换至 v2.0.1/)).toBeVisible()
    await expect(draft).toHaveValue('保留我的草稿')
    await other.close()
    await page.bringToFront()
    await button('立即刷新').click()
    await expect(page).toHaveTitle(/2\.0\.1/)
    await open()
    await button('恢复内置版本').click()
    await button('确认恢复').click()
    await button('立即刷新').click()
    await expect(page).not.toHaveTitle(/2\.0\.1/)
    await expect(button('账号菜单')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await service.close()
  }
})
