import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

// Regenerate the checked-in mobile icons and Windows test icon from the web logo.
const output = join(import.meta.dirname, 'icons')
mkdirSync(output, { recursive: true })
const svg = readFileSync(join(import.meta.dirname, '../../src/web/public/sib.svg')).toString('base64')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
  for (const profile of ['dev', 'prod']) {
    const images = await page.evaluate(async ({ profile, svg }) => {
      const logo = new Image()
      logo.src = 'data:image/svg+xml;base64,' + svg
      await logo.decode()
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { alpha: false })
      document.body.style.margin = '0'
      document.body.replaceChildren(canvas)
      return [256, 192, 128, 64, 48, 32, 24, 16, 1024].map(size => {
        canvas.width = canvas.height = size
        ctx.scale(size / 1024, size / 1024)
        ctx.fillStyle = 'white'
        ctx.fillRect(0, 0, 1024, 1024)
        ctx.drawImage(logo, 100, 100, 824, 824)
        if (profile === 'dev') {
          ctx.translate(1024, 0)
          ctx.rotate(Math.PI / 4)
          ctx.fillStyle = '#dc2626'
          ctx.fillRect(-420, -10, 840, 370)
          ctx.fillStyle = '#fff'
          ctx.font = 'bold 112px "Microsoft YaHei", sans-serif'
          ctx.textAlign = 'center'
          ctx.fillText('测试服', 0, 295)
        }
        return [size, size === 1024 ? '' : canvas.toDataURL('image/png').split(',')[1]]
      })
    }, { profile, svg })
    // Chromium's canvas PNG encoder keeps an alpha channel even on an opaque canvas.
    const ios = await page.screenshot()
    if (ios[25] !== 2) throw Error('iOS 图标必须是无透明通道的 RGB 图片。')
    writeFileSync(join(output, profile + '.png'), ios)
    const icons = new Map(images.map(([size, data]) => [size, Buffer.from(data, 'base64')]))
    writeFileSync(join(output, profile + '-android.png'), icons.get(192))
    if (profile !== 'dev') continue
    icons.delete(1024)
    icons.delete(192)
    const header = Buffer.alloc(6 + icons.size * 16)
    header.writeUInt16LE(1, 2)
    header.writeUInt16LE(icons.size, 4)
    let entry = 6, offset = header.length
    for (const [size, png] of icons) {
      header[entry] = header[entry + 1] = size % 256
      header.writeUInt16LE(1, entry + 4)
      header.writeUInt16LE(24, entry + 6)
      header.writeUInt32LE(png.length, entry + 8)
      header.writeUInt32LE(offset, entry + 12)
      offset += png.length
      entry += 16
    }
    writeFileSync(join(output, 'dev.ico'), Buffer.concat([header, ...icons.values()]))
  }
} finally {
  await browser.close()
}
