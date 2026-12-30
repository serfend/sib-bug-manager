// @ts-check
export const toolLimits = {
  count: 100, file: 32 * 1024 * 1024, total: 256 * 1024 * 1024,
  title: 48, version: 24, description: 180, url: 2048,
}
export const toolChunkSize = 1024 * 1024
// Keep multipart fields and boundaries inside the same 1 MiB budget as raw chunks.
export const toolFormOverhead = 16 * 1024
export const toolDirectLimit = toolChunkSize - toolFormOverhead
export const toolTypes = ['zip', '7z', 'rar', 'exe', 'msi', 'xlsx', 'pdf', 'txt', 'csv', 'json', 'jsonl']

/** @param {string} value */
export function toolLinkError(value) {
  const error = '请输入有效的 HTTP 或 HTTPS 链接，不能包含账号或密码'
  if (typeof value !== 'string' || value.length > toolLimits.url || !/^https?:\/\/[^/]/i.test(value) ||
      /[\s\\\p{Cc}\p{Cf}]/u.test(value)) return error
  try {
    const url = new URL(value)
    return url.username || url.password ? error : ''
  } catch {
    return error
  }
}

/** @param {string} name @param {number} size */
export function toolFileError(name, size) {
  if (!size) return '不能上传空文件'
  if (size > toolLimits.file) return '单个工具不能超过 32 MB'
  if (name.length > 120 || name !== name.trim() || /[<>:"/\\|?*\p{Cc}\p{Cf}\u2028\u2029]/u.test(name) ||
    /^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) return '文件名不合法或超过 120 个字符'
  if (name.lastIndexOf('.') < 1 || !toolTypes.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase()))
    return '不支持此类型，请打包为 ZIP 后上传'
  return ''
}
