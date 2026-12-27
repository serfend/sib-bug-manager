// @ts-check
export const productModelLimit = 64

// Older issues have no model. Only normalize for display/comparison, not on read from storage.
/** @param {unknown} value */
export function productModelText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** @param {unknown} value */
export function productModelError(value) {
  if (typeof value !== 'string') return '产品型号必须是文本'
  const model = value.trim()
  if (model.length > productModelLimit) return '产品型号最多 ' + productModelLimit + ' 个字符'
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(model)) return '产品型号不能包含换行或无效字符'
  return ''
}
