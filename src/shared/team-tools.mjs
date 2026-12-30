// @ts-check
export const toolLimits = {
  count: 100, file: 32 * 1024 * 1024, total: 256 * 1024 * 1024,
  title: 48, version: 24, description: 180,
}
export const toolChunkSize = 1024 * 1024
export const toolTypes = ['zip', '7z', 'rar', 'exe', 'msi', 'xlsx', 'pdf', 'txt', 'csv', 'json', 'jsonl']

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
