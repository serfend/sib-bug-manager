import { Readable } from 'node:stream'
import { crc32, createInflate, inflateSync } from 'node:zlib'
import { attachmentLimits as limits, currentOutput, generalAttachment, isAttachmentImage } from '../../shared/attachments.mjs'

const MB = 1024 * 1024
const imageError = '图片已损坏或格式不受支持'
const fileError = '仅支持 PNG、JPEG 图片和 UTF-8 编码的 TXT、LOG 文件'

function check(ok, message = imageError, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status })
}

function dimensions(width, height) {
  check(width && height)
  check(
    width <= 8192 && height <= 8192 && width * height <= 16777216,
    '图片单边不能超过 8192 像素，总像素不能超过 16777216',
    413,
  )
  return { width, height }
}

// Bound decompression to the expected scanlines, including the seven Adam7 passes.
async function checkPixels(parts, width, height, bits, interlaced) {
  const passes = interlaced
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]]
  const rows = []
  for (const [x, y, dx, dy] of passes) {
    if (x >= width) continue
    const bytes = 1 + Math.ceil((Math.ceil((width - x) / dx) * bits) / 8)
    for (let i = y; i < height; i += dy) rows.push(bytes)
  }
  const stream = Readable.from(parts).pipe(createInflate())
  let row = 0,
    remaining = 0
  try {
    for await (const chunk of stream) {
      let offset = 0
      while (offset < chunk.length) {
        if (!remaining) {
          check(row < rows.length && chunk[offset] <= 4)
          remaining = rows[row++]
        }
        const count = Math.min(remaining, chunk.length - offset)
        remaining -= count
        offset += count
      }
    }
    check(
      row === rows.length && !remaining && stream.bytesWritten === parts.reduce((n, b) => n + b.length, 0),
    )
  } catch {
    check(false)
  }
}

function pngChunks(data) {
  check(data.length >= 45 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
  const size = dimensions(data.readUInt32BE(16), data.readUInt32BE(20))
  const depth = data[24],
    color = data[25]
  const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
  check(depths[color]?.includes(depth) && !data[26] && !data[27] && data[28] <= 1)
  const parts = []
  let palette = false,
    ended = false
  for (let offset = 8; offset + 12 <= data.length; ) {
    const length = data.readUInt32BE(offset)
    const end = offset + 8 + length
    check(end + 4 <= data.length && crc32(data.subarray(offset + 4, end)) === data.readUInt32BE(end))
    const type = data.toString('latin1', offset + 4, offset + 8)
    if (offset === 8) check(type === 'IHDR' && length === 13)
    else if (type === 'PLTE') {
      check(!palette && !parts.length && color !== 0 && color !== 4)
      check(length && length % 3 === 0 && length <= (color === 3 ? 3 * 2 ** depth : 768))
      palette = true
    } else if (type === 'IDAT') {
      check(!ended && parts.length < 8192 && (color !== 3 || palette))
      parts.push(data.subarray(offset + 8, end))
    } else if (type === 'IEND') {
      check(!length && end + 4 === data.length && parts.length)
      const bits = depth * { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color]
      return { ...size, parts, bits, interlaced: data[28] }
    } else {
      check(/^[a-z][a-zA-Z]{3}$/.test(type) && type !== 'acTL')
      if (parts.length) ended = true
    }
    offset = end + 4
  }
  check(false)
}

async function png(data) {
  const { width, height, parts, bits, interlaced } = pngChunks(data)
  await checkPixels(parts, width, height, bits, interlaced)
  return { width, height, type: 'image/png' }
}

// Catalog transactions are synchronous. Only inflate the fixed-size RGB(A) canvas thumbnail.
export function validPngIcon(base64, side) {
  try {
    const data = Buffer.from(base64, 'base64')
    if (data.toString('base64') !== base64) return false
    const { width, height, parts, bits, interlaced } = pngChunks(data)
    if (width !== side || height !== side || interlaced || data[24] !== 8 || ![24, 32].includes(bits)) return false
    const stride = 1 + width * bits / 8
    const raw = inflateSync(Buffer.concat(parts), { maxOutputLength: height * stride })
    if (raw.length !== height * stride) return false
    for (let i = 0; i < raw.length; i += stride) if (raw[i] > 4) return false
    return true
  } catch {
    return false
  }
}

// Parse segment boundaries, not signatures embedded in EXIF or compressed scan data.
function jpeg(data) {
  check(data[0] === 0xff && data[1] === 0xd8)
  let frame,
    components,
    quantization = false,
    huffman = false,
    scans = 0
  let pos = 2
  while (pos < data.length) {
    check(data[pos] === 0xff)
    while (data[pos] === 0xff) pos++
    const marker = data[pos++]
    if (marker === 0xd9) {
      check(scans && pos === data.length)
      return { ...frame, type: 'image/jpeg' }
    }
    check(pos + 2 <= data.length)
    const length = data.readUInt16BE(pos)
    const end = pos + length
    check(length >= 2 && end <= data.length)
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      check(!frame && length >= 11 && data[pos + 2] === 8)
      components = data[pos + 7]
      check([1, 3, 4].includes(components) && length === 8 + 3 * components)
      frame = dimensions(data.readUInt16BE(pos + 5), data.readUInt16BE(pos + 3))
    } else if (marker === 0xdb || marker === 0xc4) {
      // A segment may contain multiple quantization or Huffman tables.
      let cursor = pos + 2
      check(cursor < end)
      while (cursor < end) {
        const info = data[cursor++]
        check((info & 15) <= 3 && info >> 4 <= 1)
        if (marker === 0xdb) {
          cursor += info >> 4 ? 128 : 64
          quantization = true
        } else {
          check(cursor + 16 <= end)
          let symbols = 0
          for (let i = 0; i < 16; i++) symbols += data[cursor++]
          check(symbols > 0 && symbols <= 256)
          cursor += symbols
          huffman = true
        }
      }
      check(cursor === end)
    } else if (marker === 0xda) {
      check(frame && quantization && huffman && ++scans <= 100)
      const channels = data[pos + 2]
      check(channels && channels <= components && length === 6 + 2 * channels)
      pos = end
      while (pos < data.length) {
        if (data[pos] !== 0xff) pos++
        else if (!data[pos + 1] || (data[pos + 1] >= 0xd0 && data[pos + 1] <= 0xd7)) pos += 2
        else break
      }
      check(pos > end)
      continue
    } else check((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe || (marker === 0xdd && length === 4))
    pos = end
  }
  check(false)
}

function filename(raw) {
  let name
  try {
    name = decodeURIComponent(raw || '')
      .trim()
      .normalize('NFC')
  } catch {
    check(false, '附件名称编码无效')
  }
  check(
    name.length <= 120 &&
      Buffer.byteLength(name) <= 240 &&
      !name.startsWith('.') &&
      !/[<>:"/\\|?*\p{Cc}\p{Cf}\u2028\u2029]/u.test(name) &&
      !/^(con|prn|aux|nul|com\d|lpt\d)\s*\./i.test(name),
    '附件名称无效，请使用不含路径和特殊字符的短文件名',
  )
  check(/\.(png|jpe?g|txt|log)$/i.test(name), fileError, 415)
  return name
}

async function inspect(name, data, kind = generalAttachment) {
  check(kind === generalAttachment || kind === currentOutput, '不支持的附件分类')
  const details = await inspectContent(name, data)
  check(kind !== currentOutput || isAttachmentImage(details.type), '电流输出图仅支持 PNG、JPEG 图片', 415)
  return { kind, ...details }
}

function inspectContent(name, data) {
  check(Buffer.isBuffer(data) && data.length, '不能上传空文件')
  if (/\.png$/i.test(name)) return png(data)
  if (/\.jpe?g$/i.test(name)) return jpeg(data)
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    check(false, fileError, 415)
  }
  check(text.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text), fileError, 415)
  // Keep common stack-trace labels while rejecting markup disguised as logs.
  const markup = /<(?:[!?]|\/[a-z]|(?!(?:anonymous|init|clinit|module|unknown)>)[a-z][\w:-]*(?=[\s/>]))/i
  check(!markup.test(text), '不支持 HTML 或 SVG 内容', 415)
  return { type: 'text/plain', width: null, height: null }
}

function checkQuota(files, size) {
  check(files.length < limits.count, `每条缺陷最多添加 ${limits.count} 个附件`, 413)
  check(
    files.reduce((n, f) => n + f.size, size) <= limits.total,
    `每条缺陷的附件总大小不能超过 ${limits.total / MB} MB`,
    413,
  )
}

export { MB, limits, filename, inspect, checkQuota }
