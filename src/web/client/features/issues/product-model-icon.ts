import { modelIconSize as side } from '../../../../shared/product-model.mjs'

export async function convertModelIcon(file: File) {
  if (file.size > 5 * 1024 * 1024) throw Error('PNG 文件不能超过 5 MB')
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  if (header.byteLength !== 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(12) !== 0x49484452) throw Error('请选择有效的 PNG 图片')
  const width = header.getUint32(16)
  const height = header.getUint32(20)
  if (width > 8192 || height > 8192 || width * height > 16777216) throw Error('图片尺寸过大，请缩小后上传')

  const image = await createImageBitmap(file).catch(() => { throw Error('PNG 图片已损坏或无法读取') })
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = side
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法生成图标，请重试')
    ctx.imageSmoothingQuality = 'high'
    const scale = side / Math.max(image.width, image.height)
    const w = Math.max(1, Math.round(image.width * scale))
    const h = Math.max(1, Math.round(image.height * scale))
    ctx.drawImage(image, Math.floor((side - w) / 2), Math.floor((side - h) / 2), w, h)
    return { png: canvas.toDataURL('image/png').split(',')[1] }
  } finally {
    image.close()
  }
}

export function downloadModelIcon(name: string, base64: string) {
  // A single-entry ICO can embed the normalized PNG directly after its directory.
  const png = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  const directory = new DataView(new ArrayBuffer(22))
  directory.setUint16(2, 1, true)
  directory.setUint16(4, 1, true)
  directory.setUint8(6, side)
  directory.setUint8(7, side)
  directory.setUint16(10, 1, true)
  directory.setUint16(12, 32, true)
  directory.setUint32(14, png.length, true)
  directory.setUint32(18, directory.byteLength, true)
  const url = URL.createObjectURL(new Blob([directory, png], { type: 'image/x-icon' }))
  const link = document.createElement('a')
  link.href = url
  link.download = (name || 'model').replace(/[<>:"/\\|?*]/g, '_') + '.ico'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
