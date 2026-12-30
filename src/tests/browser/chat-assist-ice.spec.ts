import { createSocket } from 'node:dgram'
import { expect, test, type Page } from '@playwright/test'
import { api, login } from './account'

test.use({ launchOptions: { args: ['--allow-loopback-in-peer-connection'] } })

// Loopback-only STUN fixture. Each browser UDP port gets a separate mapping.
// No traffic crosses the simulated NATs until both endpoints have sent checks.
async function simulatedNat() {
  const ip = '127.0.0.1'
  const [stun, ...ports] = await Promise.all(Array.from({ length: 9 }, async () => {
    const socket = createSocket('udp4')
    await new Promise<void>(resolve => socket.bind(0, ip, resolve))
    return socket
  }))
  const hosts: number[] = []
  const opened = new Set<string>()
  let closed = false
  ports.forEach((socket, dest) => socket.on('message', (packet, sender) => {
    const src = hosts.indexOf(sender.port)
    if (closed || src < 0 || src === dest || !hosts[dest]) return
    opened.add(src + ':' + dest)
    if (opened.has(dest + ':' + src)) ports[src].send(packet, hosts[dest], ip)
  }))
  stun.on('message', (request, sender) => {
    if (request.length < 20 || request.readUInt16BE(0) !== 1 || request.readUInt32BE(4) !== 0x2112a442) return
    if (!hosts.includes(sender.port)) hosts.push(sender.port)
    const mapped = ports[hosts.indexOf(sender.port)]
    if (!mapped) return
    // Binding success containing only the mapped IPv4 address (RFC 5389).
    const reply = Buffer.from('0101000c0000000000000000000000000000000000010008000100007f000001', 'hex')
    request.copy(reply, 4, 4, 20)
    reply.writeUInt16BE(mapped.address().port, 26)
    setTimeout(() => { if (!closed) stun.send(reply, sender.port, ip) }, 650).unref()
  })
  let late = 0
  async function isolate(page: Page) {
    await page.route('**/assist/*', async route => {
      const req = route.request()
      if (req.method() === 'GET') {
        const response = await route.fetch()
        const status = await response.json()
        if (status.state === 'accepted') status.iceServers = [{ urls: 'stun:' + ip + ':' + stun.address().port }]
        return route.fulfill({ response, json: status })
      }
      const data = req.postDataJSON()
      // Hide the LAN path. Neither the media transport nor WebRTC stats are mocked.
      if (data.sdp) data.sdp = data.sdp.split('\r\n').filter((line: string) => !line.includes(' typ host ')).join('\r\n')
      if (data.candidates) {
        data.candidates = data.candidates.filter((item: RTCIceCandidateInit) => item.candidate?.includes(' typ srflx '))
        if (!data.candidates.length) return route.fulfill({ json: {} })
        late += data.candidates.length
      }
      return route.continue({ postData: JSON.stringify(data) })
    })
  }
  return {
    isolate, opened, late: () => late,
    close() {
      closed = true
      for (const sock of [stun, ...ports]) sock.close()
    },
  }
}

test('P2P assistance through two NAT mappings with late STUN replies and no LAN or TURN', async ({ page, browser }) => {
  test.setTimeout(40000)
  const viewer = await browser.newPage()
  const nat = await simulatedNat()
  const button = (client: Page, name: string) => client.getByRole('button', { name, exact: true })
  try {
    const actor = await login(page)
    const peer = await login(viewer, 'chen')
    const room = await page.request.post(api + 'chat/1', {
      headers: { 'X-Sib-Actor': String(actor) }, data: { members: [peer] },
    })
    expect(room.ok()).toBeTruthy()
    await page.addInitScript(() => {
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas')
        const stream = canvas.captureStream(10)
        const timer = setInterval(() => {
          if (!stream.active) return clearInterval(timer)
          canvas.getContext('2d')!.fillRect(0, 0, 100, 100)
        }, 100)
        return stream
      }
    })
    for (const client of [page, viewer]) {
      await nat.isolate(client)
      await client.goto('/team#chat')
    }
    await button(page, '陈良').click()
    await button(viewer, '吴丽').click()
    await button(page, '发起远程协助').click()
    await button(page, '发送邀请').click()
    await button(viewer, '接受邀请').click()
    await button(page, '选择共享画面').click()
    const video = viewer.locator('.assist-session video')
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth), { timeout: 15000 }).toBeGreaterThan(0)
    expect(nat.late()).toBeGreaterThan(0)
    expect(nat.opened.size).toBeGreaterThanOrEqual(2)
    await video.click()
    await expect(page.locator('.assist-pointer')).toBeVisible()
    await button(page, '共享画质与连接信息').click()
    await expect(page.locator('.assist-network')).toContainText('P2P 打洞')
    await button(viewer, '结束协助').click()
    await expect(page.locator('.assist-session')).toHaveCount(0)
  } finally {
    await viewer.close()
    await page.unrouteAll({ behavior: 'wait' })
    nat.close()
  }
})
