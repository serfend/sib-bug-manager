import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { password } from './account'

test.use({ launchOptions: { args: ['--allow-loopback-in-peer-connection'] } })

test('TURN: founder downloads a dedicated agent, verifies before cutover and returns to the business host', async ({
  page, browser,
}, info) => {
  test.skip(!existsSync('release/turn/windows-amd64') || process.env.SIB_CHAT_ICE_SERVERS !== undefined,
    'Build TURN agents first and use managed ICE settings')
  test.setTimeout(90000)
  const dir = await mkdtemp(join(tmpdir(), 'sib-relay-test-'))
  const server = await startService({ port: 0, filename: join(dir, 'workspace.sqlite'),
    frontend: webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null }) })
  const url = server.url + '/team'
  const base = url + '/api/'
  const other = await browser.newPage()
  const sharer = await page.context().newPage()
  let child: ChildProcess | undefined
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const capture = async (name: string) => {
    await page.mouse.move(0, 0)
    await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
  }
  try {
    const { member: actor } = await (await page.request.post(base + 'auth/register', {
      data: { login: 'founder', name: '吴丽', project: '客户端', password },
    })).json()
    const { code } = await (await page.request.post(base + 'admin/invites', {
      data: { project: 1, role: '开发工程师' },
    })).json()
    const { member: peer } = await (await other.request.post(base + 'auth/register', {
      data: { login: 'tester', name: '陈良', code, password },
    })).json()
    expect((await other.request.get(base + 'admin/turn')).status()).toBe(403)
    const admin = base + 'admin/turn'
    const initial = await (await page.request.get(admin)).json()
    expect(initial.active.kind).toBe('local')
    expect(initial.active.secret).toBeUndefined()
    expect((await page.request.post(admin + '/ssh', { data: {
      actor, revision: 0, address: '127.0.0.1', platform: 'linux-amd64', port: 3478, sshHost: '127.0.0.1',
      sshPort: 22, login: 'root', password: 'unused', fingerprint: '',
    } })).status()).toBe(400)
    await page.goto(url + '#turn-settings')
    await expect(page.locator('.turn-current')).toBeVisible()
    if (!initial.running) {
      await page.getByLabel('服务端口').fill('36580')
      await click('保存配置')
    }
    await click('检测连接')
    await expect(page.getByText(/检测通过，已完成/)).toBeVisible()
    await capture('local')
    const localPort = (await (await page.request.get(admin)).json()).active.port
    const headers = { 'X-Sib-Actor': String(actor) }
    const { id } = await (await page.request.post(base + 'chat/1', { headers, data: { members: [peer] } })).json()
    for (const client of [sharer, other]) {
      await client.addInitScript(transport => {
        const Original = window.RTCPeerConnection
        window.RTCPeerConnection = class extends Original {
          constructor(config: RTCConfiguration = {}) {
            const iceServers = (config.iceServers ?? []).flatMap(s => Array.isArray(s.urls)
              ? s.urls.filter(url => url.endsWith(transport)).map(url => ({ ...s, urls: url })) : [])
            super({ ...config, iceTransportPolicy: 'relay', iceServers })
            document.body.dataset.relay = String(iceServers[0]?.urls)
          }
        }
      }, client === sharer ? 'udp' : 'tcp')
    }
    await sharer.addInitScript(() => {
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')!
        const stream = canvas.captureStream(15)
        const timer = setInterval(() => {
          if (!stream.active) return clearInterval(timer)
          ctx.fillStyle = 'blue'
          ctx.fillRect(0, 0, 300, 150)
          ctx.clearRect(Date.now() % 300, 0, 10, 150)
        }, 70)
        return stream
      }
    })
    await sharer.goto(url + '#chat')
    await other.goto(url + '#chat')
    const send = (name: string) => sharer.getByRole('button', { name, exact: true }).click()
    const receive = (name: string) => other.getByRole('button', { name, exact: true }).click()
    await send('陈良')
    await receive('吴丽')
    const video = other.locator('.assist-frame video')
    async function share(port: number) {
      await page.request.post(base + 'chat/1/' + id + '/assist', { headers, data: {
        share: true, clientId: String(port).padStart(32, '0'),
      } })
      await receive('接受邀请')
      await send('选择共享画面')
      await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth), { timeout: 15000 }).toBe(300)
      await expect(sharer.locator('body')).toHaveAttribute('data-relay', 'turn:127.0.0.1:' + port + '?transport=udp')
      await expect(other.locator('body')).toHaveAttribute('data-relay', 'turn:127.0.0.1:' + port + '?transport=tcp')
      await send('共享画质与连接信息')
      await expect(sharer.locator('.assist-metrics')).toContainText('TURN 中继', { timeout: 8000 })
    }
    async function verifyAfterSwitch() {
      await video.click()
      await expect(sharer.locator('.assist-pointer')).toBeVisible()
      await receive('结束协助')
      await expect(sharer.locator('.assist-session')).toHaveCount(0)
    }
    await click('SSH 部署')
    await expect(page.getByLabel('主机密钥指纹')).toBeVisible()
    await capture('ssh')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await capture('mobile')
    await page.setViewportSize({ width: 1440, height: 900 })
    await click('下载 Agent')
    await page.getByLabel('中继 IPv4').fill('127.0.0.1')
    await page.getByLabel('服务端口').fill('36581')
    const windows = process.platform === 'win32'
    await page.getByLabel('系统架构').selectOption(windows ? 'windows-amd64' : 'linux-' + (process.arch === 'arm64' ? 'arm64' : 'amd64'))
    const save = page.waitForEvent('download')
    await click('下载 Agent 安装包')
    const archive = join(dir, 'agent.zip')
    await (await save).saveAs(archive)
    await expect(page.getByText('待启用节点')).toBeVisible()
    await capture('agent')
    const pending = await (await page.request.get(admin)).json()
    expect(pending.active.kind).toBe('local')
    expect(pending.pending.secret).toBeUndefined()
    expect((await page.request.post(admin + '/cancel', { data: { actor, revision: 0 } })).status()).toBe(409)
    await click('检测并启用')
    await expect(page.getByText(/中继分配检测失败/)).toBeVisible({ timeout: 11000 })
    expect((await (await page.request.get(admin)).json()).active.kind).toBe('local')
    if (windows) execFileSync('tar', ['-xf', archive, '-C', dir], { windowsHide: true })
    else execFileSync('unzip', ['-q', archive, '-d', dir])
    child = spawn(join(dir, 'sibtrack-turn' + (windows ? '.exe' : '')), { windowsHide: true })
    await once(child.stdout!, 'data')
    await share(localPort)
    await click('检测并启用')
    await expect(page.locator('.turn-current')).toContainText('专用中继服务器')
    await expect(page.locator('.turn-current')).toContainText('127.0.0.1:36581')
    await verifyAfterSwitch()
    await capture('enabled')
    await share(36581)
    await click('业务服务器')
    if (!initial.running) await page.getByLabel('服务端口').fill('36580')
    page.once('dialog', dialog => dialog.accept())
    await click('切回业务服务器')
    await expect(page.locator('.turn-current')).toContainText('业务服务器')
    await verifyAfterSwitch()
  } finally {
    if (child && child.exitCode === null) {
      const done = once(child, 'exit')
      child.kill()
      await done
    }
    await sharer.close()
    await other.close()
    await server.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
