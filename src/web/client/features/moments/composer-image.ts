export const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
const maxBytes = 768 * 1024

export async function compressPhoto(file: File) {
  if (!imageTypes.includes(file.type)) throw Error('请选择 JPG、PNG 或 WebP 图片')
  if (file.size > 16 * 1024 * 1024) throw Error('单张原图不能超过 16 MB')
  const image = await createImageBitmap(file).catch(() => { throw Error('无法读取图片，请检查文件') })
  try {
    const edge = Math.max(image.width, image.height)
    if (edge > 10000 || image.width * image.height > 48_000_000) throw Error('图片尺寸过大，请缩小后再试')
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error('无法处理图片，请重试')
    // Cap the encoded size as well as the dimensions; noisy images can be much larger.
    for (let scale = Math.min(1, 2048 / edge); scale * edge >= 1; scale *= 0.75) {
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
      if (!blob || blob.type !== 'image/jpeg') break
      if (blob.size > maxBytes) continue
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(Error('图片读取失败'))
        reader.readAsDataURL(blob)
      })
    }
    throw Error('图片压缩失败，请重新选择')
  } finally {
    image.close()
  }
}
