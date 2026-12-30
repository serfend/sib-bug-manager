import { expect, test } from '@playwright/test'
import { generateKeyPairSync, sign } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { digest, magic, maxUpload, readWebPackage } from '../../api/hot-package.mjs'
import { startService } from '../../api/service.mjs'
import { desktopInstaller } from '../../desktop/main/installer.mjs'
import { webFrontend } from '../../web/host.mjs'
import { buildHotPackage, prepareHotPackage } from '../../tools/hot-release.mjs'

for (const deployment of ['server', 'desktop']) {
  test('matches the signed full installer and can choose a compatible API update: ' + deployment, async ({ page }, info) => {
    const root = info.outputPath('release')
    const dist = join(root, 'dist')
    const folder = join(root, '发布包')
    const nested = join(folder, '完整安装')
    mkdirSync(nested, { recursive: true })
    cpSync(process.env.SIB_TEST_WEB_DIST || resolve('dist'), dist, { recursive: true })
    const key = generateKeyPairSync('ed25519').privateKey
    const server = 'SibTrack-Server-2.0.12.zip'
    const desktop = 'SibTrack-Setup-2.0.12-x64.exe'
    const name = deployment === 'desktop' ? desktop : server
    writeFileSync(join(nested, server), 'fixture-server')
    writeFileSync(join(nested, desktop), 'fixture-desktop')
    writeFileSync(join(folder, name), 'fixture-broken')
    writeFileSync(join(folder, name.replace('.12', '.13')), 'unexpected')
    const full = prepareHotPackage(folder, '2.0.12', { dist, key })({
      server: join(nested, server), desktop: join(nested, desktop),
    })
    const manifest = join(dist, 'version.json')
    const base = JSON.parse(readFileSync(manifest, 'utf8'))
    const { routes } = readWebPackage(readFileSync(join(folder, full)), base.publicKey)
    Object.assign(base, { version: '2.0.0', server: 'b'.repeat(64) })
    writeFileSync(manifest, JSON.stringify(base))
    const source = routes + `
      const mount = module.exports.mountRoutes
      module.exports = { mountRoutes(router, context) {
        mount(router, context)
        router.get('/api/revision', (req, res) => res.json({ version: '2.0.9' }))
      } }
    `
    const files = [
      ['index.html', Buffer.from('<script src="/assets/main.js"></script>').toString('base64')],
      ['assets/main.js', Buffer.from('/* test */').toString('base64')],
    ]
    const payload = gzipSync(JSON.stringify({ ...base, version: '2.0.9', routes: source, api: digest(source), files }))
    writeFileSync(join(folder, '2.0.9.sibhot'), Buffer.concat([magic, sign(null, payload, key), payload]))
    const frontend = webFrontend(undefined, { dist, storage: join(root, 'storage'), deployment })
    const uploads: number[] = []
    const inspect = frontend.updates.inspect
    frontend.updates.inspect = (buffer: Buffer, session: string) => {
      uploads.push(buffer.length)
      return inspect(buffer, session)
    }
    const service = await startService({ port: 0, filename: ':memory:', frontend })
    try {
      const url = service.url + '/team'
      await page.request.post(url + '/api/auth/register', {
        data: { login: 'owner', password: 'SibTrack-test-account', name: '林青', project: '客户端' },
      })
      await page.goto(url)
      await page.getByRole('button', { name: '系统管理', exact: true }).click()
      await page.getByText('系统更新', { exact: true }).click()
      const dialog = page.getByRole('dialog')
      const apply = dialog.getByRole('button', { name: '确认应用' })
      await page.getByLabel('热更新包', { exact: true }).setInputFiles(join(folder, full))
      await expect(dialog).toContainText('无法热更新')
      const input = page.getByLabel('完整升级包', { exact: true })
      await input.setInputFiles(join(folder, name))
      await expect(dialog).toContainText('同名文件与签名清单不符')
      await expect(dialog.getByText('另存已验证的完整包')).toHaveCount(0)
      await input.setInputFiles(join(nested, name))
      await expect(dialog).toContainText('校验通过')
      expect(uploads).toHaveLength(1)
      await page.getByLabel('热更新文件夹', { exact: true }).setInputFiles(folder)
      await expect(dialog).toContainText('发布包/完整安装/' + name)
      await expect(dialog).not.toContainText(name === desktop ? server : desktop)
      await expect(dialog).toContainText('已匹配完整升级包')
      await expect(apply).toHaveCount(0)
      expect(uploads.every(size => size > 1000)).toBeTruthy()
      await dialog.screenshot({ path: info.outputPath('matched-' + deployment + '.png'), animations: 'disabled' })
      await page.setViewportSize({ width: 360, height: 740 })
      expect(await dialog.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await dialog.screenshot({ path: info.outputPath('mobile-' + deployment + '.png'), animations: 'disabled' })
      await page.setViewportSize({ width: 1280, height: 820 })
      const download = page.waitForEvent('download')
      await dialog.getByText('另存已验证的完整包').click()
      const saved = await download
      expect(saved.suggestedFilename()).toBe(name)
      expect(readFileSync(await saved.path())).toEqual(readFileSync(join(nested, name)))
      await dialog.getByText('查看升级步骤').click()
      await expect(dialog).toContainText(deployment === 'desktop' ? '退出客户端' : '解压到新目录')
      await dialog.screenshot({ path: info.outputPath('guide-' + deployment + '.png'), animations: 'disabled' })
      await dialog.getByText('检查当前版本').click()
      await expect(dialog).toContainText('当前安装版本仍为 v2.0.0')
      await dialog.getByText('返回', { exact: true }).click()
      if (deployment === 'server') {
        let submitted = 0
        frontend.updates.bindInstaller({
          async stage(stream: AsyncIterable<Buffer>, expected: { target: string }, recheck: () => Promise<void>, unlock: () => void) {
            const chunks = []
            for await (const chunk of stream) chunks.push(chunk)
            expect(Buffer.concat(chunks).toString()).toBe('fixture-server')
            await recheck()
            submitted++
            return { id: 'test', target: expected.target, start: unlock }
          },
        })
        await page.getByLabel('热更新文件夹', { exact: true }).setInputFiles(folder)
        const confirm = dialog.getByRole('button', { name: '确认升级' })
        await expect(confirm).toBeDisabled()
        await expect(dialog).toContainText('服务端或数据接口已变化')
        await page.setViewportSize({ width: 360, height: 740 })
        expect(await dialog.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
        await dialog.screenshot({ path: info.outputPath('confirm-mobile.png'), animations: 'disabled' })
        await page.setViewportSize({ width: 1280, height: 820 })
        await dialog.getByRole('checkbox').check()
        await expect(confirm).toBeEnabled()
        await dialog.screenshot({ path: info.outputPath('confirm.png'), animations: 'disabled' })
        expect(submitted).toBe(0)
        await confirm.click()
        await expect(dialog).toContainText('正在等待服务恢复')
        expect(submitted).toBe(1)
        frontend.updates.bindInstaller({ result: { id: 'test', target: '2.0.12', state: 'rolledBack' } })
        await expect(dialog).toContainText('新版启动失败，已回退')
        await dialog.screenshot({ path: info.outputPath('rollback.png'), animations: 'disabled' })
      } else {
        let quit: { cancel: () => void } | undefined
        frontend.updates.bindInstaller(desktopInstaller(root, join(root, 'test.sqlite'), job => { quit = job }))
        await page.getByLabel('热更新文件夹', { exact: true }).setInputFiles(folder)
        const confirm = dialog.getByRole('button', { name: '确认升级' })
        await expect(confirm).toBeDisabled()
        await page.setViewportSize({ width: 360, height: 740 })
        expect(await dialog.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
        await page.setViewportSize({ width: 1280, height: 820 })
        await dialog.getByLabel('已保存工作，可以退出并安装').check()
        await expect(confirm).toBeEnabled()
        await dialog.screenshot({ path: info.outputPath('desktop-confirm.png'), animations: 'disabled' })
        expect(quit).toBeUndefined()
        await confirm.click()
        await expect(dialog).toContainText('正在重启客户端')
        expect(quit).toBeDefined()
        quit!.cancel()
        await expect(dialog).toContainText('已取消完整更新')
      }
      await dialog.getByRole('button', { name: '重新选择', exact: true }).click()
      if (deployment === 'desktop') {
        const both = join(root, 'both')
        mkdirSync(both)
        const exe = readFileSync(join(nested, desktop))
        writeFileSync(join(both, desktop), exe)
        const compatible = gzipSync(JSON.stringify({ ...base, version: '2.0.12', files,
          installers: { desktop: { size: exe.length, sha256: digest(exe) } } }))
        writeFileSync(join(both, full), Buffer.concat([magic, sign(null, compatible, key), compatible]))
        await page.getByLabel('热更新文件夹', { exact: true }).setInputFiles(both)
        await expect(apply).toBeEnabled()
        await dialog.getByText('查看完整升级 v2.0.12').click()
        await expect(dialog).not.toContainText('无法热更新')
        await expect(dialog.getByRole('button', { name: '确认升级' })).toBeDisabled()
        await dialog.getByText('改用兼容热更新 v2.0.12').click()
        await expect(apply).toBeEnabled()
      }
      await page.getByLabel('热更新文件夹', { exact: true }).setInputFiles(folder)
      await dialog.getByText('改用兼容热更新 v2.0.9').click()
      await expect(dialog).toContainText('同时切换网页和业务 API')
      await dialog.screenshot({ path: info.outputPath('api-review.png'), animations: 'disabled' })
      expect((await page.request.get(url + '/api/revision')).status()).toBe(404)
      await apply.click()
      await expect(dialog).toContainText('网页和业务 API 已切换至 v2.0.9')
      expect(await (await page.request.get(url + '/api/revision')).json()).toEqual({ version: '2.0.9' })
      await dialog.screenshot({ path: info.outputPath('api-done.png'), animations: 'disabled' })
    } finally {
      await service.close()
    }
  })
}

test('folder scan selects the highest compatible signed version and applies only after confirmation', async ({ page }, info) => {
  const root = info.outputPath('release')
  const dist = join(root, 'dist')
  const folder = join(root, '发布包')
  const nested = join(folder, '网页')
  mkdirSync(nested, { recursive: true })
  cpSync(process.env.SIB_TEST_WEB_DIST || resolve('dist'), dist, { recursive: true })
  const key = generateKeyPairSync('ed25519').privateKey
  buildHotPackage(root, '2.0.0', { dist, key })
  const base = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
  function pack(version: string, server = base.server) {
    const files = [
      ['index.html', Buffer.from('<script src="/assets/main.js"></script>').toString('base64')],
      ['assets/main.js', Buffer.from('/* test */').toString('base64')],
    ]
    const payload = gzipSync(JSON.stringify({ ...base, files, version, server }))
    return Buffer.concat([magic, sign(null, payload, key), payload])
  }
  const service = await startService({
    port: 0, filename: ':memory:', frontend: webFrontend(undefined, { dist, storage: join(root, 'storage') }),
  })
  try {
    const url = service.url + '/team'
    await page.request.post(url + '/api/auth/register', {
      data: { login: 'owner', password: 'SibTrack-test-account', name: '林青', project: '客户端' },
    })
    await page.goto(url)
    await page.getByRole('button', { name: '系统管理', exact: true }).click()
    await page.getByText('系统更新', { exact: true }).click()
    const choose = page.getByRole('button', { name: '选择文件夹' })
    const apply = page.getByRole('button', { name: '确认应用' })
    const input = page.getByLabel('热更新文件夹', { exact: true })
    const dialog = page.getByRole('dialog')
    let uploads = 0
    page.on('request', request => {
      if (request.url().endsWith('/admin/updates/inspect')) uploads++
    })
    await expect(choose).toBeVisible()
    await dialog.screenshot({ path: info.outputPath('choose.png') })
    writeFileSync(join(folder, 'setup.exe'), 'unrelated')
    const picker = page.waitForEvent('filechooser')
    await choose.click()
    await (await picker).setFiles(folder)
    await expect(dialog).toContainText('没有 .sibhot 热更新包')
    expect(uploads).toBe(0)

    writeFileSync(join(folder, 'empty.sibhot'), '')
    const large = join(folder, 'large.sibhot')
    writeFileSync(large, '')
    truncateSync(large, maxUpload + 1)
    const damaged = pack('2.0.12')
    damaged[damaged.length - 1] ^= 1
    writeFileSync(join(folder, 'broken.sibhot'), damaged)
    writeFileSync(join(folder, 'old.sibhot'), pack('2.0.0'))
    writeFileSync(join(folder, 'server.sibhot'), pack('2.0.11', 'a'.repeat(64)))
    await page.getByLabel('热更新包', { exact: true }).setInputFiles(join(folder, 'server.sibhot'))
    await expect(dialog).toContainText('无法热更新，当前版本未变')
    await expect(dialog).toContainText('SibTrack-Server-2.0.11.zip')
    await expect(dialog).toContainText('SibTrack-Setup-2.0.11-x64.exe')
    await expect(apply).toHaveCount(0)
    await dialog.screenshot({ path: info.outputPath('full-upgrade.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 360, height: 740 })
    await expect(page.locator('aside')).toBeHidden()
    await dialog.screenshot({ path: info.outputPath('full-upgrade-mobile.png'), animations: 'disabled' })
    expect(await dialog.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.setViewportSize({ width: 1280, height: 820 })
    const retry = page.waitForEvent('filechooser')
    await dialog.getByRole('button', { name: '从文件夹查找兼容包' }).click()
    await (await retry).setFiles(folder)
    await expect(dialog).toContainText('未找到可用的热更新包')
    await expect(dialog).toContainText('签名校验失败')
    await expect(dialog).toContainText('服务端或数据接口已变化')
    await expect(dialog).toContainText('SibTrack-Server-2.0.11.zip')
    await expect(dialog).not.toContainText('SibTrack-Server-2.0.12.zip')
    await expect(apply).toHaveCount(0)
    expect(uploads).toBe(4)
    await dialog.screenshot({ path: info.outputPath('unavailable.png') })

    writeFileSync(join(nested, 'SibTrack-HotUpdate-2.0.10.SIBHOT'), pack('2.0.10'))
    writeFileSync(join(nested, 'SibTrack-HotUpdate-9.0.0.sibhot'), pack('2.0.9'))
    const inspect = '**/admin/updates/inspect'
    let checks = 0
    await page.route(inspect, route => ++checks === 1 ? route.continue()
      : route.fulfill({ status: 403, json: { message: '无权继续检查' } }), { times: 2 })
    await input.setInputFiles(nested)
    await expect(dialog).toContainText('无权继续检查')
    await expect(apply).toHaveCount(0)

    const pause = Promise.withResolvers<void>()
    await page.route(inspect, async route => {
      await pause.promise
      await route.abort()
    }, { times: 1 })
    await input.setInputFiles(folder)
    await dialog.getByRole('button', { name: '取消检查' }).click()
    await expect(choose).toBeVisible()
    await expect(apply).toHaveCount(0)
    pause.resolve()

    await input.setInputFiles(folder)
    await expect(apply).toBeVisible()
    await expect(dialog).toContainText('v2.0.10')
    await expect(dialog).toContainText('发布包/网页/SibTrack-HotUpdate-2.0.10.SIBHOT')
    await expect(dialog).toContainText('共 7 个更新包，2 个可用，跳过 5 个')
    await expect(dialog).not.toContainText('SibTrack-Server-')
    await dialog.getByText('查看完整升级 v2.0.11').click()
    await expect(dialog).toContainText('未找到同版服务端 ZIP')
    await expect(apply).toHaveCount(0)
    await dialog.getByText('改用兼容热更新 v2.0.10').click()
    expect((await (await page.request.get(service.url + '/version.json')).json()).version).toBe('2.0.0')
    await dialog.screenshot({ path: info.outputPath('recommended.png') })
    await page.setViewportSize({ width: 360, height: 740 })
    await expect(page.locator('aside')).toBeHidden()
    expect(await dialog.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await dialog.screenshot({ path: info.outputPath('mobile.png') })
    await apply.click()
    await expect(dialog).toContainText('网页已切换至 v2.0.10')
    expect((await (await page.request.get(service.url + '/version.json')).json()).version).toBe('2.0.10')
  } finally {
    await service.close()
  }
})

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
    if (await button('系统管理').getAttribute('aria-expanded') === 'false') await button('系统管理').click()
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
    await expect(page.getByText(/SibTrack-Server-/)).toHaveCount(0)
    await expect(button('确认应用')).toHaveCount(0)
    await page.setViewportSize({ width: 360, height: 740 })
    await expect(page.locator('aside')).toBeHidden()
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
