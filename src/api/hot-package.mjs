import { createHash, createPublicKey, verify } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

export const magic = Buffer.from('SibTrack-Web/1\n')
export const maxUpload = 16 * 1024 * 1024
export const routePackages = ['express', 'nodemailer', 'marked', 'parse5']
export const routeDependencies = new Set([
  ...routePackages, 'node:crypto', 'node:fs', 'node:path', 'node:stream', 'node:zlib',
])
export const digest = value => createHash('sha256').update(value).digest('hex')
export const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

function validInstallers(installers) {
  return installers && typeof installers === 'object' && !Array.isArray(installers) &&
    Object.entries(installers).every(([kind, file]) => ['server', 'desktop'].includes(kind) &&
      Number.isSafeInteger(file?.size) && file.size > 0 && validDigest(file.sha256))
}

export const validVersion = value => typeof value === 'string' && /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value)
export const webFile = name => typeof name === 'string' &&
  /^(?:index\.html|sib\.svg|assets\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,199}\.(?:js|css|woff2|svg|png|webp|jpg|ico))$/.test(name)

export function readWebPackage(bytes, publicKey) {
  const offset = magic.length + 64
  if (!Buffer.isBuffer(bytes) || bytes.length <= offset || bytes.length > maxUpload ||
      !bytes.subarray(0, magic.length).equals(magic))
    throw Error('不是支持的 SibTrack 热更新包，请选择 .sibhot 文件。')
  const key = createPublicKey(publicKey)
  const payload = bytes.subarray(offset)
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, payload, key, bytes.subarray(magic.length, offset)))
    throw Error('签名校验失败。请使用同一发布密钥生成的完整更新包。')

  // Authenticate the compressed bytes before allocating or parsing any web content.
  const data = JSON.parse(gunzipSync(payload, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8'))
  if (data.format !== 1 || !validVersion(data.version) || !Array.isArray(data.files) ||
      data.files.length > 1024 || ![data.desktop, data.server].every(validDigest) ||
      (data.api !== undefined && !validDigest(data.api)) ||
      (data.installers !== undefined && !validInstallers(data.installers)))
    throw Error('更新清单无效，请使用完整发布包。')
  if (data.routes !== undefined && (typeof data.routes !== 'string' || !data.routes ||
      Buffer.byteLength(data.routes) > 2 * 1024 * 1024 || digest(data.routes) !== data.api))
    throw Error('业务接口模块无效。')
  const files = new Map()
  for (const [name, encoded] of data.files) {
    if (!webFile(name) || files.has('/' + name) || typeof encoded !== 'string' || !encoded)
      throw Error('更新包包含不支持的文件。')
    const body = Buffer.from(encoded, 'base64')
    if (body.toString('base64') !== encoded) throw Error('资源内容不完整。')
    files.set('/' + name, body)
  }
  const html = files.get('/index.html')?.toString('utf8') || ''
  const assets = [...html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/g)].map(match => match[1])
  if (!assets.some(name => name.endsWith('.js')) || assets.some(name => !files.has(name)))
    throw Error('更新包缺少网页入口或依赖资源。')
  return { version: data.version, server: data.server, desktop: data.desktop, files,
    api: data.api, routes: data.routes, installers: data.installers }
}

export function incompatibilities(next, base, current) {
  const reasons = []
  if (next.version.localeCompare(current, 'en', { numeric: true }) <= 0)
    reasons.push('版本未高于当前网页，请选择更新的发布包。')
  if (next.server !== base.server || (next.api !== base.api && (!base.api || !next.routes)))
    reasons.push('服务端或数据接口已变化。请先备份数据，再部署同版服务端；本地独立运行请升级安装包。')
  if (next.desktop !== base.desktop)
    reasons.push('桌面组件已变化。请从托盘完全退出并安装新版客户端。共享部署还需切换到配套的完整服务端。')
  return reasons
}
