// @ts-check
export const productModelLimit = 64
export const builtInModels = Object.freeze(['GS1', 'GS3', 'ECO'])

// Defaults are independent of project creation date. Migrated catalogs can already contain them.
/** @param {Pick<import('./workspace-types.js').Project, 'productModels'>} project */
export function productModelsFor(project) {
  return [...new Set([...builtInModels, ...(project.productModels ?? [])])]
}

/** @param {string[]} models @param {string} name @param {string} [previous] */
export function hasModelName(models, name, previous) {
  const normalized = name.trim().toLowerCase()
  return models.some((model) => model !== previous && model.toLowerCase() === normalized)
}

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
