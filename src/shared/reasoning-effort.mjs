export const effortPresets = { auto: '跟随模型', low: '低', medium: '中', high: '高' }
export const effortLimit = 128

/** @param {unknown} value */
export function effortError(value) {
  if (typeof value !== 'string' || !value.trim()) return '请输入自定义思考强度'
  if (value.length > effortLimit || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value))
    return '思考强度须为不超过 ' + effortLimit + ' 个字符的单行文本'
  return ''
}
