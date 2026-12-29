import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Plus, Undo2 } from 'lucide-react'
import { evidenceLimits } from '../../../../shared/step-evidence.mjs'
import { IconButton } from '../../ui/controls'

export type EvidenceSource = { image: ImageBitmap } | { log: string }

export async function readEvidence(file: File): Promise<EvidenceSource> {
  if (!file.size) throw Error('文件为空')
  if (/\.(txt|log)$/i.test(file.name)) {
    if (file.size > evidenceLimits.log) throw Error('日志不能超过 512 KB')
    try {
      const log = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (log.includes('\0')) throw Error()
      return { log }
    } catch {
      throw Error('请选择 UTF-8 编码的纯文本日志')
    }
  }
  if (file.size > evidenceLimits.file) throw Error('图片不能超过 5 MB')
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  if (!/\.(png|jpe?g)$/i.test(file.name) || !(signature[0] === 137 && signature[1] === 80 ||
    signature[0] === 255 && signature[1] === 216)) throw Error('请选择 PNG、JPEG 截图或 TXT、LOG 日志')
  const image = await createImageBitmap(file).catch(() => { throw Error('无法读取图片，请检查格式') })
  if (image.width > 8192 || image.height > 8192 || image.width * image.height > 16777216) {
    image.close()
    throw Error('图片单边不能超过 8192 像素，总像素不能超过 16777216')
  }
  return { image }
}

export type Region = { x: number; y: number; w: number; h: number }
type Point = Pick<Region, 'x' | 'y'>

function point(e: PointerEvent<HTMLCanvasElement>) {
  const bounds = e.currentTarget.getBoundingClientRect()
  const clamp = (n: number) => Math.min(100, Math.max(0, n * 100))
  return { x: clamp((e.clientX - bounds.left) / bounds.width), y: clamp((e.clientY - bounds.top) / bounds.height) }
}

function area(start: Point, end: Point) {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    w: Math.abs(start.x - end.x), h: Math.abs(start.y - end.y) }
}

// Paint the same opaque pixels for review and export. Never upload the source bitmap or a CSS overlay.
function paint(canvas: HTMLCanvasElement, image: ImageBitmap, regions: Region[]) {
  const { width, height } = image
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(image, 0, 0)
  ctx.fillStyle = '#15191e'
  for (const { x, y, w, h } of regions) {
    const left = Math.floor(width * x / 100)
    const top = Math.floor(height * y / 100)
    ctx.fillRect(left, top, Math.ceil(width * (x + w) / 100) - left, Math.ceil(height * (y + h) / 100) - top)
  }
}

export function maskedScreenshot(image: ImageBitmap, regions: Region[]): Promise<Blob> {
  if (!regions.length) throw Error('截图尚未遮挡')
  const canvas = document.createElement('canvas')
  paint(canvas, image, regions)
  return new Promise((resolve, reject) => canvas.toBlob((blob) =>
    blob ? resolve(blob) : reject(Error('图片导出失败，请重试')), 'image/png'))
}

const fields = { x: '左边距', y: '上边距', w: '宽度', h: '高度' }

export function ScreenshotEditor({ image, regions, change, disabled }: {
  image: ImageBitmap; regions: Region[]; change: (next: Region[]) => void; disabled: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const origin = useRef<Point | null>(null)
  const [drag, setDrag] = useState<Region>()
  const [box, setBox] = useState({ x: 0, y: 0, w: 30, h: 10 })
  useLayoutEffect(() => { paint(canvas.current!, image, regions) }, [image, regions])
  function finish(e: PointerEvent<HTMLCanvasElement>) {
    if (!origin.current || !e.isPrimary) return
    const next = area(origin.current, point(e))
    origin.current = null
    setDrag(undefined)
    if (!disabled && next.w && next.h) change([...regions, next])
  }
  const valid = box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0 &&
    box.x + box.w <= 100 && box.y + box.h <= 100
  return <>
    <div className="step-shot-tools">
      <strong>拖选遮挡区域 · 已遮挡 {regions.length} 处</strong>
      <IconButton name="撤销上次遮挡" icon={Undo2} disabled={disabled || !regions.length}
        onClick={() => change(regions.slice(0, -1))} />
    </div>
    <div className="step-shot">
      <canvas aria-label="截图遮挡预览" ref={canvas}
        onPointerDown={(e) => {
          if (disabled || !e.isPrimary || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          origin.current = point(e)
        }}
        onPointerMove={(e) => { if (origin.current && e.isPrimary) setDrag(area(origin.current, point(e))) }}
        onPointerUp={finish}
        onLostPointerCapture={() => { origin.current = null; setDrag(undefined) }} />
      {drag && <span style={{ left: drag.x + '%', top: drag.y + '%', width: drag.w + '%', height: drag.h + '%' }} />}
    </div>
    <details>
      <summary>按位置遮挡（百分比）</summary>
      <div className="step-shot-tools">
        {(Object.keys(fields) as (keyof Region)[]).map((key) =>
          <label className="field" key={key}>{fields[key]}
            <input type="number" min={0} max={100} disabled={disabled}
              value={Number.isFinite(box[key]) ? box[key] : ''}
              onChange={(e) => setBox({ ...box, [key]: e.target.valueAsNumber })} />
          </label>)}
        <button type="button" className="btn" disabled={disabled || !valid}
          onClick={() => change([...regions, box])}><Plus size={15} />添加遮挡</button>
      </div>
    </details>
  </>
}
