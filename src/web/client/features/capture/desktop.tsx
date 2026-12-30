import { createRoot } from 'react-dom/client'
import CaptureEditor from './editor'
import { encode, type Box } from './drawing'

type Snapshot = {
  width: number; height: number; active: number
  images: (Box & { png: Uint8Array<ArrayBuffer> })[]
}

declare global {
  interface Window {
    captureWindow?: {
      frame: () => Promise<Snapshot>
      ready: () => void
      close: () => void
      finish: (format: string, bytes: Uint8Array) => Promise<boolean>
    }
  }
}

async function compose({ width, height, images, active }: Snapshot) {
  const frame = document.createElement('canvas')
  frame.width = width
  frame.height = height
  const context = frame.getContext('2d', { alpha: false })!
  const screens: Box[] = []
  for (const { png, ...rect } of images) {
    const image = await createImageBitmap(new Blob([png], { type: 'image/png' }))
    context.drawImage(image, rect.x, rect.y, rect.width, rect.height)
    image.close()
    screens.push(rect)
  }
  if (active > 0) screens.unshift(...screens.splice(active, 1))
  return { frame, screens }
}

async function launch(host: NonNullable<Window['captureWindow']>) {
  const { frame, screens } = await compose(await host.frame())
  createRoot(document.getElementById('capture')!).render(
    <CaptureEditor frame={frame} screens={screens} cancel={host.close} finish={async (canvas, format) => {
      const blob = await encode(canvas, format || 'png')
      return host.finish(format, new Uint8Array(await blob.arrayBuffer()))
    }} />)
  requestAnimationFrame(() => requestAnimationFrame(host.ready))
}

const host = window.captureWindow
if (host) void launch(host).catch(host.close)
