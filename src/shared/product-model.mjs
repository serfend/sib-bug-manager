// @ts-check
/** @import { ProductModelProfile, Project } from './workspace-types.js' */
export const productModelLimit = 64
export const builtInModels = Object.freeze(['GS1', 'GS3', 'ECO'])
export const modelIcons = /** @type {const} */ ([
  'box', 'cpu', 'circuit', 'monitor', 'phone', 'tablet', 'server', 'radio', 'battery', 'zap', 'layers', 'wrench',
])
export const modelIconSize = 96
export const modelTagLimit = 8
export const modelTagLength = 20
export const modelDescriptionLimit = 300

/** @type {ProductModelProfile} */
const defaults = { rev: 0, alias: '', icon: null, tags: [], description: '', enabled: true, hidden: false }

/** @param {Pick<Project, 'productModelProfiles'>} project @param {string} name */
export function modelProfile({ productModelProfiles: profiles }, name) {
  return profiles && Object.hasOwn(profiles, name) ? profiles[name] : defaults
}

/** @param {ProductModelProfile} profile */
export function modelProfileError(profile) {
  if (!profile || !Number.isSafeInteger(profile.rev) || profile.rev < 0 ||
      typeof profile.enabled !== 'boolean' || typeof profile.hidden !== 'boolean') return '型号状态无效'
  const { icon } = profile
  if (icon !== null) {
    if (typeof icon === 'object') {
      if (Object.keys(icon).length !== 1 || typeof icon.png !== 'string' || icon.png.length > 65536 ||
          !icon.png.startsWith('iVBORw0KGgo')) return '型号图标须为有效的 PNG 图片'
    } else if (!modelIcons.includes(icon)) return '请选择有效的型号图标'
  }
  if (typeof profile.alias !== 'string' || productModelError(profile.alias) || profile.alias !== profile.alias.trim()) {
    return '别名须为单行文本，最多 ' + productModelLimit + ' 个字符'
  }
  if (typeof profile.description !== 'string' || profile.description.length > modelDescriptionLimit ||
      /[\p{Cs}\u0000]/u.test(profile.description)) return '简介须为有效文本，最多 ' + modelDescriptionLimit + ' 个字符'
  if (!Array.isArray(profile.tags) || profile.tags.length > modelTagLimit) return '最多添加 ' + modelTagLimit + ' 个标签'
  if (profile.tags.some((t) => !t || productModelError(t) || t !== t.trim() || t.length > modelTagLength || /[,，]/.test(t))) {
    return '标签不能为空或含逗号，每个最多 ' + modelTagLength + ' 个字符'
  }
  if (new Set(profile.tags.map((t) => t.toLowerCase())).size !== profile.tags.length) return '标签不能重复'
  return ''
}

/** @param {Project} project @param {string} name */
export function canSelectModel(project, name) {
  const { enabled, hidden } = modelProfile(project, name)
  return enabled && !hidden && (builtInModels.includes(name) || !!project.productModels?.includes(name))
}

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
