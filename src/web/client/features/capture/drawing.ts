export type Frame = HTMLCanvasElement | HTMLImageElement
export type Point = { x: number; y: number }
export type Box = Point & { width: number; height: number }
export type Tool = 'move' | 'rectangle' | 'ellipse' | 'arrow' | 'pen' | 'text' | 'privacy' | 'black'
export type Mark = {
  tool: Tool; start: Point; end: Point; color: string; size: number; points?: Point[]; text?: string
}

export const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value))
export function box(a: Point, b: Point): Box {
  const x = Math.floor(Math.min(a.x, b.x))
  const y = Math.floor(Math.min(a.y, b.y))
  return { x, y, width: Math.ceil(Math.max(a.x, b.x)) - x, height: Math.ceil(Math.max(a.y, b.y)) - y }
}
export function move(area: Box, dx: number, dy: number, frame: Frame) {
  return { ...area, x: clamp(Math.round(area.x + dx), frame.width - area.width),
    y: clamp(Math.round(area.y + dy), frame.height - area.height) }
}
export function resize(area: Box, edge: string, to: Point) {
  const { x, y, width, height } = area
  return box({ x: edge.includes('w') ? to.x : x, y: edge.includes('n') ? to.y : y },
    { x: edge.includes('e') ? to.x : x + width, y: edge.includes('s') ? to.y : y + height })
}

function draw(ctx: CanvasRenderingContext2D, mark: Mark) {
  const { start, end, tool, color, size } = mark
  const { x, y, width, height } = box(start, end)
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.lineWidth = size
  ctx.beginPath()
  switch (tool) {
    case 'rectangle': ctx.strokeRect(x, y, width, height); return
    case 'ellipse':
      ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI)
      break
    case 'arrow': {
      const angle = Math.atan2(end.y - start.y, end.x - start.x)
      const length = Math.min(size * 4 + 5, Math.hypot(width, height) / 2)
      ctx.moveTo(start.x, start.y)
      ctx.lineTo(end.x, end.y)
      for (const dir of [angle + 0.45, angle - 0.45]) {
        ctx.moveTo(end.x, end.y)
        ctx.lineTo(end.x - length * Math.cos(dir), end.y - length * Math.sin(dir))
      }
      break
    }
    case 'pen':
      ctx.moveTo(start.x, start.y)
      for (const p of mark.points ?? []) ctx.lineTo(p.x, p.y)
      ctx.lineTo(end.x, end.y)
      break
    case 'text':
      ctx.font = '600 ' + size + 'px "Microsoft YaHei", sans-serif'
      ctx.textBaseline = 'top'
      ctx.fillText(mark.text ?? '', start.x, start.y)
      return
    case 'privacy':
    case 'black':
      // Opaque, outward-rounded pixels; never derive the replacement from the source.
      ctx.fillStyle = tool === 'black' ? '#000' : '#202d3d'
      ctx.fillRect(x, y, width, height)
      if (tool === 'privacy' && width >= 48 && height >= 18) {
        const font = Math.min(18, Math.floor(height * .65), Math.floor(width / 4))
        ctx.fillStyle = '#fff'
        ctx.font = '600 ' + font + 'px sans-serif'
        ctx.textBaseline = 'middle'
        ctx.textAlign = 'center'
        ctx.fillText(width >= 6 * font ? '内容已隐藏' : '已隐藏', x + width / 2, y + height / 2)
        ctx.textAlign = 'start'
      }
      return
  }
  ctx.stroke()
}

// Preview and export use the same source pixels and clipping order, independent of display DPI.
export function paint(canvas: HTMLCanvasElement, frame: Frame, area: Box | undefined, marks: Mark[], crop = false) {
  const ctx = canvas.getContext('2d')!
  ctx.save()
  if (crop && area) ctx.translate(-area.x, -area.y)
  ctx.drawImage(frame, 0, 0)
  if (area) {
    ctx.beginPath()
    ctx.rect(area.x, area.y, area.width, area.height)
    ctx.clip()
    for (const mark of marks) if (mark.tool !== 'black') draw(ctx, mark)
    for (const mark of marks) if (mark.tool === 'black') draw(ctx, mark)
  }
  ctx.restore()
}

export function exportCrop(frame: Frame, area: Box, marks: Mark[]) {
  const canvas = document.createElement('canvas')
  canvas.width = area.width
  canvas.height = area.height
  paint(canvas, frame, area, marks, true)
  return canvas
}

export function encode(canvas: HTMLCanvasElement, format = 'png'): Promise<Blob> {
  if (format === 'bmp') {
    // Uncompressed 32-bit top-down DIB, BGRA channel order.
    const { width, height } = canvas
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    const header = new DataView(new ArrayBuffer(54))
    header.setUint16(0, 0x424d)
    header.setUint32(2, pixels.length + 54, true)
    header.setUint32(10, 54, true)
    header.setUint32(14, 40, true)
    header.setUint32(18, width, true)
    header.setInt32(22, -height, true)
    header.setUint16(26, 1, true)
    header.setUint16(28, 32, true)
    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i]
      pixels[i] = pixels[i + 2]
      pixels[i + 2] = red
    }
    return Promise.resolve(new Blob([header, pixels], { type: 'image/bmp' }))
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error()),
    format === 'jpg' ? 'image/jpeg' : 'image/png', .96))
}
