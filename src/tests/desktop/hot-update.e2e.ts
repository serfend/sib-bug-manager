import { _electron, expect, test } from '@playwright/test'
import { generateKeyPairSync, sign } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { buildHotPackage } from '../../tools/hot-release.mjs'
import { digest, magic } from '../../api/hot-package.mjs'

test('embedded Electron hosts a signed web update outside its installed files across restarts', async ({}, info) => {
  const root = info.outputPath('app')
  const dist = join(root, 'dist')
  cpSync(process.env.SIB_TEST_WEB_DIST || resolve('dist'), dist, { recursive: true })
  for (const path of ['package.json', 'src/desktop', 'src/shared', 'src/api', 'src/web/host.mjs'])
    cpSync(path, join(root, path), { recursive: true })
  const key = generateKeyPairSync('ed25519').privateKey
  const releases = join(root, 'releases')
  mkdirSync(releases)
  const update = join(releases, buildHotPackage(releases, '2.1.1', { dist, key }))
  const next = JSON.parse(gunzipSync(readFileSync(update).subarray(magic.length + 64)).toString())
  next.routes += '\n// New desktop API revision'
  next.api = digest(next.routes)
  const payload = gzipSync(JSON.stringify(next))
  writeFileSync(update, Buffer.concat([magic, sign(null, payload, key), payload]))
  buildHotPackage(releases, '2.1.0', { dist, key })
  const manifest = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
  for (const version of ['2.1.0', '2.1.1']) {
    const app = await _electron.launch({
      args: [root, '--user-data-dir=' + info.outputPath('profile')],
      env: { ...process.env, PORT: '0', SIB_DB: ':memory:', SIB_SERVER_URL: '' },
    })
    try {
      const page = await app.firstWindow()
      await expect(page.locator('meta[name=sib-version]')).toHaveAttribute('content', version)
      expect(await page.evaluate(() => window.sibDesktop?.host)).toBe(manifest.desktop)
      if (version === '2.1.1') {
        await expect(page.locator('h1')).toHaveText('创建团队空间')
        expect(await page.evaluate(() => fetch('/version.json').then(res => res.json()))).toMatchObject({ api: next.api })
        continue
      }
      await page.getByLabel('姓名', { exact: true }).fill('管理员')
      await page.getByLabel('登录账号').fill('owner')
      await page.getByLabel('密码', { exact: true }).fill('SibTrack-test-account')
      await page.getByRole('button', { name: '创建并登录' }).click()
      await page.getByRole('button', { name: '系统管理', exact: true }).click()
      await page.getByRole('button', { name: '系统更新', exact: true }).click()
      expect(await page.evaluate(() => fetch('/team/api/admin/updates').then(res => res.json())))
        .toMatchObject({ deployment: 'desktop', apiEnabled: true })
      await page.getByLabel('热更新文件夹', { exact: true }).setInputFiles(releases)
      await expect(page.getByText('v2.1.1', { exact: true })).toBeVisible()
      await expect(page.getByText(/将同时切换网页和业务 API/)).toBeVisible()
      await page.getByRole('button', { name: '确认应用' }).click()
      await page.getByRole('button', { name: '立即刷新' }).click()
      await expect(page.locator('meta[name=sib-version]')).toHaveAttribute('content', '2.1.1')
      expect(JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))).toEqual(manifest)
    } finally {
      await app.close()
    }
  }
})
