export function httpOrigin(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.href !== url.origin + '/' || url.hostname.includes('*'))
    throw Error('请使用完整的 HTTP(S) 根地址，不含账号、路径、查询参数或通配符')
  return url.origin
}
