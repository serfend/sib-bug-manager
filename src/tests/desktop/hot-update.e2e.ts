import { _electron, expect, test } from '@playwright/test'
import { generateKeyPairSync, sign } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { buildHotPackage, prepareHotPackage } from '../../tools/hot-release.mjs'
import { digest, magic } from '../../api/hot-package.mjs'

function testApp(root: string) {
  const dist = join(root, 'dist')
  cpSync(process.env.SIB_TEST_WEB_DIST || resolve('dist'), dist, { recursive: true })
  for (const path of ['package.json', 'src/desktop', 'src/shared', 'src/api', 'src/web/host.mjs', 'src/deploy/server/snapshot.mjs'])
    cpSync(path, join(root, path), { recursive: true })
  const key = generateKeyPairSync('ed25519').privateKey
  const releases = join(root, 'releases')
  mkdirSync(releases)
  return { dist, key, releases }
}

test('installed Windows desktop drains, backs up and hands the signed installer to Electron on exit', async ({}, info) => {
  test.skip(process.platform !== 'win32')
  const root = info.outputPath('app')
  const { dist, key, releases } = testApp(root)
  const profile = info.outputPath('profile')
  const filename = join(profile, 'sib.sqlite')
  const exe = join(releases, 'SibTrack-Setup-2.2.0-x64.exe')
  writeFileSync(exe, 'test-only installer')
  prepareHotPackage(releases, '2.2.0', { dist, key })({ desktop: exe })
  const manifest = join(dist, 'version.json')
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')),
    version: '2.1.0', desktop: digest('older desktop') }))
  // Simulate the installation directory and intercept the OS handoff. No installer is executed.
  writeFileSync(join(root, 'Uninstall SibTrack.exe'), 'fixture')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'sibtrack-test', main: 'boot.mjs' }))
  writeFileSync(join(root, 'boot.mjs'), `
    import { app, dialog } from 'electron'
    import { writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    Object.defineProperty(app, 'isPackaged', { value: true })
    process.execPath = join(import.meta.dirname, 'SibTrack.exe')
    app.relaunch = options => writeFileSync(join(import.meta.dirname, 'launch.json'), JSON.stringify(options ?? null))
    dialog.showErrorBox = (...args) => console.error(...args)
    await import('./src/desktop/main.mjs')
  `)
  const app = await _electron.launch({
    args: [root, '--user-data-dir=' + profile],
    env: { ...process.env, PORT: '0', SIB_DB: filename, SIB_SERVER_URL: '', SIB_ATTACHMENT_ROOT: '' },
  })
  let exited = false
  app.once('close', () => { exited = true })
  try {
    const page = await app.firstWindow()
    await page.getByLabel('姓名', { exact: true }).fill('管理员')
    await page.getByLabel('登录账号').fill('owner')
    await page.getByLabel('密码', { exact: true }).fill('SibTrack-test-account')
    await page.getByRole('button', { name: '创建并登录' }).click()
    await page.getByRole('button', { name: '系统管理', exact: true }).click()
    await page.getByRole('button', { name: '系统更新', exact: true }).click()
    await page.getByLabel('热更新文件夹', { exact: true }).setInputFiles(releases)
    const confirm = page.getByRole('button', { name: '确认升级' })
    await expect(confirm).toBeDisabled()
    await page.getByRole('checkbox', { name: '已保存工作，可以退出并安装' }).check()
    await page.getByRole('dialog').screenshot({ path: info.outputPath('desktop-upgrade.png'), animations: 'disabled' })
    expect(existsSync(join(profile, 'full-updates'))).toBe(false)
    const closed = app.waitForEvent('close')
    await confirm.click()
    await closed
    const options = JSON.parse(readFileSync(join(root, 'launch.json'), 'utf8'))
    expect(options.args).toEqual(['/S', '--updated', '--force-run'])
    const [id] = readdirSync(filename + '.team.backups')
    expect(existsSync(join(filename + '.team.backups', id, 'team.sqlite'))).toBe(true)
    expect(options.execPath).toBe(join(profile, 'full-updates', id + '.exe'))
    expect(readFileSync(options.execPath)).toEqual(readFileSync(exe))
  } finally {
    if (!exited) await app.close()
  }
})

test('embedded Electron hosts a signed web update outside its installed files across restarts', async ({}, info) => {
  const root = info.outputPath('app')
  const { dist, key, releases } = testApp(root)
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
