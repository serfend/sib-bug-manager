import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { desktop } from '../notifications/desktop'
import CaptureEditor from './editor'
import { encode } from './drawing'

async function snapshot() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
  const video = document.createElement('video')
  try {
    video.muted = true
    video.srcObject = stream
    await video.play()
    const frame = document.createElement('canvas')
    frame.width = video.videoWidth
    frame.height = video.videoHeight
    if (!frame.width || !frame.height) throw Error()
    frame.getContext('2d')!.drawImage(video, 0, 0)
    return frame
  } finally {
    stream.getTracks().forEach(track => track.stop())
    video.srcObject = null
  }
}

export function useCapture(toast: (message: string, tone?: 'success' | 'error') => void) {
  const pending = useRef(false)
  const [frame, setFrame] = useState<HTMLCanvasElement>()
  async function start() {
    if (pending.current || frame) return
    pending.current = true
    try {
      if (desktop?.screenshot) {
        if (!await desktop.screenshot()) toast('截图失败，请检查屏幕录制权限', 'error')
      } else if (typeof navigator.mediaDevices?.getDisplayMedia === 'function') setFrame(await snapshot())
      else toast('此环境不支持选屏截图，请使用桌面端或支持屏幕捕获的 HTTPS 浏览器', 'error')
    } catch (error) {
      if (!(error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name))) {
        toast('未能获取屏幕画面，请检查权限后重试', 'error')
      }
    } finally { pending.current = false }
  }
  async function finish(image: HTMLCanvasElement, format: string) {
    if (!format) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': encode(image) })])
      toast('截图已复制到剪贴板', 'success')
    } else {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await encode(image, format))
      link.download = 'SibTrack-' + Date.now() + '.' + format
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    }
    return true
  }
  return { start, editor: frame && createPortal(
    <CaptureEditor frame={frame} cancel={() => setFrame(undefined)} finish={finish} />, document.body) }
}
