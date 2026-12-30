import { expect, test, type Page } from '@playwright/test'
import { login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const editor = (page: Page) => page.getByRole('textbox', { name: '输入消息' })
const card = (page: Page) => page.getByRole('region', { name: '远程协助邀请' }).last()

test('private assistance from a group, mobile response, real peer video and pointer, draft isolation', async ({
  page, browser,
}, info) => {
  test.setTimeout(55000)
  page.setDefaultTimeout(8500)
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  phone.setDefaultTimeout(8500)
  try {
    await login(page)
    await login(phone, 'chen')
    // Replace just the OS picker. The stream, WebRTC handshake, media and data channel are real.
    await page.addInitScript(() => {
      let picked = 0
      const setParameters = RTCRtpSender.prototype.setParameters
      RTCRtpSender.prototype.setParameters = async function (params) {
        await setParameters.call(this, params)
        document.body.dataset.bitrate = String(this.getParameters().encodings[0].maxBitrate)
      }
      navigator.mediaDevices.getDisplayMedia = async () => {
        if (document.body.dataset.cancel) throw new DOMException('Cancelled', 'NotAllowedError')
        const canvas = document.createElement('canvas')
        const index = ++picked
        canvas.width = index === 1 ? 800 : 960
        canvas.height = index === 1 ? 450 : 540
        const ctx = canvas.getContext('2d')!
        const frame = () => {
          ctx.fillStyle = '#f4f7fc'
          ctx.fillRect(0, 0, 800, 450)
          ctx.fillStyle = '#fff'
          ctx.fillRect(120, 60, 560, 330)
          ctx.fillStyle = '#19223b'
          ctx.font = 'bold 23px sans-serif'
          ctx.fillText('导出缺陷', 162, 124)
          ctx.font = '18px sans-serif'
          ctx.fillText('导出范围', 162, 190)
          ctx.fillText('当前筛选结果', 162, 238)
          ctx.fillStyle = '#2661df'
          ctx.fillRect(516, 302, 120, 48)
          ctx.fillStyle = 'white'
          ctx.fillText('确认导出', 540, 333)
        }
        const stream = canvas.captureStream(10)
        const timer = setInterval(frame, 100)
        const track = stream.getVideoTracks()[0]
        const stop = track.stop.bind(track)
        track.stop = () => {
          clearInterval(timer)
          stop()
          document.body.dataset.stopped = track.readyState
          document.body.dataset.stoppedSource = String(index)
        }
        document.body.dataset.picked = 'true'
        delete document.body.dataset.stopped
        return stream
      }
    })
    await phone.addInitScript(() => Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: undefined }))
    await phone.goto('/team#chat')
    await page.goto('/team#chat')
    await button(page, '项目群').click()
    await editor(page).fill('群聊未发草稿')
    await button(page, '发起远程协助').click()
    await button(page, '协助对象').click()
    await page.locator('.member-options').getByRole('button', { name: /陈良/ }).click()
    await page.screenshot({ path: info.outputPath('group-invite.png'), animations: 'disabled' })
    await button(page, '发送邀请').click()
    await expect(page.locator('.chat-heading h2')).toHaveText('陈良')
    await expect(card(page)).toContainText('等待回应')
    await button(phone, '吴丽').click()
    await expect(card(phone)).toContainText('对方邀请你查看共享画面')
    await button(phone, '拒绝').click()
    await expect(card(page)).toContainText('已拒绝')
    await editor(page).fill('这个导出范围可以帮我确认一下吗？')
    await editor(page).press('Enter')
    await expect(editor(page)).toHaveText('')
    await editor(page).fill('再看看筛选条件')
    await button(page, '发起远程协助').click()
    await expect(page.getByRole('dialog', { name: '发起远程协助' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('invite.png'), animations: 'disabled' })
    await button(page, '发送邀请').click()
    await expect(editor(page)).toHaveText('再看看筛选条件')
    await expect(button(phone, '接受邀请')).toBeVisible()
    await phone.screenshot({ path: info.outputPath('mobile.png'), animations: 'disabled' })
    await button(phone, '接受邀请').click()
    await expect(button(page, '选择共享画面')).toBeVisible()
    await expect(page.locator('body')).not.toHaveAttribute('data-picked')
    await button(page, '选择共享画面').click()
    const video = phone.locator('.assist-session video')
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth), { timeout: 15000 }).toBeGreaterThan(0)
    await expect(phone.locator('.assist-bar')).toContainText('正在查看共享画面')
    await expect(page.locator('.assist-bar')).toContainText('正在共享画面')
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(element, 0, 0, 80, 45)
      const [r, , b] = ctx.getImageData(61, 31, 1, 1).data
      return b - r
    })).toBeGreaterThan(100)
    await expect.poll(() => phone.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await button(phone, '收起共享画面').click()
    await expect(video).toBeHidden()
    await expect(button(phone, '结束协助')).toBeVisible()
    await button(phone, '展开共享画面').click()
    await expect(video).toBeVisible()
    const box = (await video.boundingBox())!
    await video.tap({ position: { x: box.width * 0.72, y: box.height * 0.72 } })
    await expect(page.locator('.assist-pointer')).toBeVisible()
    await page.locator('.chat-content').screenshot({ path: info.outputPath('sharing.png'), animations: 'disabled' })
    await button(page, '共享画质与连接信息').click()
    await expect(page.locator('.assist-metrics')).toContainText('800 × 450')
    await expect(page.locator('.assist-metrics').getByRole('switch')).toHaveCount(0)
    await expect(page.locator('body')).toHaveAttribute('data-bitrate', '4600000')
    await expect(page.locator('.assist-metrics')).toContainText('4.6 Mbps')
    for (const [name, bitrate] of [['流畅', '4000000'], ['省流', '1200000'], ['高清', '5200000']]) {
      await page.locator('.assist-metrics').getByText(name, { exact: false }).first().click()
      await expect(page.locator('body')).toHaveAttribute('data-bitrate', bitrate)
      if (name !== '高清') await button(page, '共享画质与连接信息').click()
    }
    await button(phone, '连接信息').click()
    await expect(phone.locator('.assist-metrics').getByRole('switch')).toHaveCount(0)
    await phone.keyboard.press('Escape')
    await button(phone, '放大画面').click()
    await phone.setViewportSize({ width: 844, height: 390 })
    await expect.poll(async () => (await video.boundingBox())?.width).toBeGreaterThan(500)
    const expanded = (await video.boundingBox())!
    await video.tap({ position: { x: expanded.width * 0.3, y: expanded.height * 0.6 } })
    await expect.poll(() => page.locator('.assist-pointer').evaluate(el => {
      const frame = el.parentElement!.getBoundingClientRect()
      return Math.round((el.getBoundingClientRect().left + 5 - frame.left) / frame.width * 100)
    })).toBe(30)
    await button(phone, '按原始尺寸查看').click()
    await expect.poll(async () => Math.abs((await video.boundingBox())!.width - 800)).toBeLessThan(2)
    await button(phone, '适应窗口').click()
    const touch = await phone.context().newCDPSession(phone)
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 340, y: 190 }, { x: 500, y: 190 }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 260, y: 190 }, { x: 580, y: 190 }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()
    await expect(button(phone, '适应窗口')).toHaveText('200%')
    await phone.mouse.move(520, 180)
    await phone.mouse.down()
    await phone.mouse.move(390, 180, { steps: 8 })
    await phone.mouse.up()
    await expect.poll(async () => (await video.boundingBox())!.x).toBeLessThan(-200)
    await button(phone, '适应窗口').click()
    await button(phone, '放大比例').click()
    await expect(button(phone, '适应窗口')).toHaveText('125%')
    await button(phone, '画笔标注').click()
    const zoomed = (await video.boundingBox())!
    const draw = async () => {
      const { x, y, width, height } = zoomed
      await phone.mouse.move(x + width * .63, y + height * .8)
      await phone.mouse.down()
      await phone.mouse.move(x + width * .81, y + height * .8, { steps: 12 })
      await phone.mouse.up()
    }
    const strokes = page.locator('.assist-ink polyline[points]')
    await draw()
    await expect(strokes).toHaveCount(1)
    await button(phone, '蓝色').click()
    await draw()
    await expect(strokes).toHaveCount(2)
    await button(phone, '撤销标注').click()
    await expect(strokes).toHaveCount(1)
    await phone.screenshot({ path: info.outputPath('annotate.png'), animations: 'disabled' })
    await button(phone, '清空标注').click()
    await expect(strokes).toHaveCount(0)
    await draw()
    await expect(strokes).toHaveCount(1)
    await button(phone, '适应窗口').click()
    await expect(button(phone, '适应窗口')).toHaveText('100%')
    await page.evaluate(() => { document.body.dataset.cancel = 'yes' })
    await button(page, '切换共享画面').click()
    await expect(page.getByText('未更换共享画面，仍保留原来的窗口')).toBeVisible()
    await expect(page.locator('body')).not.toHaveAttribute('data-stopped')
    await page.evaluate(() => { delete document.body.dataset.cancel })
    await button(page, '切换共享画面').click()
    await expect(page.locator('body')).toHaveAttribute('data-stopped-source', '1')
    await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth)).toBe(960)
    await expect(strokes).toHaveCount(0)
    await expect(phone.locator('.assist-ink polyline[points]')).toHaveCount(0)
    await button(page, '暂停共享').click()
    const enabled = () => page.locator('.assist-frame video').evaluate((el: HTMLVideoElement) =>
      (el.srcObject as MediaStream).getVideoTracks()[0].enabled)
    await expect.poll(enabled).toBe(false)
    await expect(phone.locator('.assist-cover')).toHaveText('对方已暂停共享')
    await button(page, '继续共享').click()
    await expect.poll(enabled).toBe(true)
    await expect(phone.locator('.assist-cover')).toHaveCount(0)
    await phone.setViewportSize({ width: 390, height: 844 })
    await button(phone, '缩小画面').click()
    await button(phone, '结束协助').click()
    await expect(page.locator('body')).toHaveAttribute('data-stopped-source', '2')
    await expect(page.locator('body')).toHaveAttribute('data-stopped', 'ended')
    await expect(card(page)).toContainText('已结束')
    await button(phone, '更多功能').click()
    await phone.screenshot({ path: info.outputPath('tools.png'), animations: 'disabled' })
    await button(phone, '远程协助').click()
    await expect(phone.getByRole('button', { name: /邀请对方协助我/ })).toBeDisabled()
    await phone.screenshot({ path: info.outputPath('mobile-invite.png'), animations: 'disabled' })
    await button(phone, '发送邀请').click()
    await expect(card(page)).toContainText('对方请求查看你的屏幕')
    await button(phone, '取消邀请').click()
    await expect(card(page)).toContainText('已取消')
    await button(phone, '发起远程协助').click()
    await button(phone, '发送邀请').click()
    await button(page, '接受邀请').click()
    await expect(phone.locator('.assist-bar')).toContainText('等待对方共享画面')
    await button(page, '选择共享画面').click()
    await expect(phone.locator('.assist-bar')).toContainText('正在查看共享画面', { timeout: 15000 })
    await button(page, '项目群').click()
    await expect(page.locator('body')).toHaveAttribute('data-stopped', 'ended')
    await expect(card(phone)).toContainText('已结束')
    await expect(editor(page)).toHaveText('群聊未发草稿')
  } finally {
    await phone.close()
  }
})
