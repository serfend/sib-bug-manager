// @ts-check
/** @import { IssueTag, TagCatalog, TagFields } from './workspace-types.js' */

// Existing defects, shared views and older clients use IDs 0..5. Never reuse a slot.
export const legacyNames = ['线上问题', '前端', '后端', '移动端', '性能', '兼容性']
const oldColors = ['#f26360', '#4387fa', '#9771ef', '#f4a836', '#20b889', '#e967a7']
const legacy = legacyNames.map((name, id) => ({ id, name, color: oldColors[id], description: '' }))
/** @type {IssueTag[]} */
const defaults = [
  { id: 6, name: '电子', color: '#3568df', description: '电子系统与电气功能' },
  { id: 7, parentId: 6, name: 'PCBA硬件', color: '#008799', description: '电路板、器件与硬件接口' },
  { id: 8, parentId: 6, name: '底软', color: '#7856ce', description: '底层固件与驱动程序' },
  { id: 9, parentId: 6, name: '低功耗蓝牙', color: '#1681ce', description: '蓝牙广播、配对与通信' },
  { id: 10, name: '结构', color: '#c7780e', description: '零件尺寸、公差与装配配合' },
  { id: 11, name: '工艺', color: '#098664', description: '加工、组装与生产过程' },
]
export const tagLimit = 256
export const tagNameLimit = 24
export const tagDescriptionLimit = 80

/** @param {TagCatalog} [catalog] @returns {IssueTag[]} */
export function tagsFor(catalog) {
  return [...legacy, ...(catalog?.items ?? defaults)]
}

/** @param {IssueTag} tag */
export const historical = (tag) => tag.id < legacy.length || !!tag.archived

/** @param {IssueTag[]} tags */
export function tagGroups(tags) {
  const active = tags.filter((t) => !historical(t))
  return active.filter((t) => t.parentId === undefined).map((root) => ({
    root, children: active.filter((t) => t.parentId === root.id),
  }))
}

/** @param {IssueTag[]} tags @param {number[]} ids */
export function tagScope(tags, ids) {
  const scope = new Set(ids)
  for (const id of ids) {
    const parent = tags[id]?.parentId
    if (parent !== undefined) scope.add(parent)
  }
  return [...scope]
}

// New view routes are stable across renames, even for tags named like built-in pages.
/** @param {number} id */
export const tagPage = (id) => legacyNames[id] ?? 'tag:' + id
/** @param {string} page */
export const pageTag = (page) => /^tag:[1-9]\d*$/.test(page) ? Number(page.slice(4)) : legacyNames.indexOf(page)
/** @param {string} page @param {TagCatalog} [catalog] */
export const tagTitle = (page, catalog) => tagsFor(catalog)[pageTag(page)]?.name ?? page

/** @param {TagFields} fields @param {IssueTag[]} tags @param {number} [id] */
export function tagError(fields, tags, id) {
  if (typeof fields?.name !== 'string' || !fields.name.trim()) return '请输入标签名称'
  const name = fields.name.trim()
  if (name.length > tagNameLimit) return '标签名称最多 ' + tagNameLimit + ' 个字符'
  if (/[、，\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) return '标签名称不能含顿号、中文逗号或控制字符'
  const duplicate = tags.find((t) => t.id !== id && t.name.toLowerCase() === name.toLowerCase())
  if (duplicate) return duplicate.archived ? '同名标签已归档，请从已归档列表恢复' : '标签名称已存在'
  if (typeof fields.color !== 'string' || !/^#[\da-f]{6}$/i.test(fields.color)) return '标签颜色无效'
  if (typeof fields.description !== 'string' || fields.description.length > tagDescriptionLimit ||
      /[\p{Cc}\p{Cs}]/u.test(fields.description)) return '标签说明无效或超长'
  const parent = fields.parentId
  if (parent !== undefined) {
    if (!Number.isInteger(parent) || !tags[parent] || parent === id || tags[parent].parentId !== undefined ||
        parent < legacy.length || (tags[parent].archived && !(id !== undefined && tags[id]?.archived)))
      return '请选择有效的一级标签'
    if (id !== undefined && tags.some((t) => t.parentId === id)) return '含子标签的标签不能移到其他标签下'
  }
  return ''
}

/** @param {TagCatalog} catalog */
export function validTagCatalog(catalog) {
  if (!Number.isSafeInteger(catalog?.rev) || catalog.rev < 1 || !Array.isArray(catalog.items) ||
      catalog.items.length < defaults.length || catalog.items.length > tagLimit) return false
  const tags = tagsFor(catalog)
  return catalog.items.every((t, i) => t?.id === i + legacy.length &&
    (t.archived === undefined || t.archived === true) && !tagError(t, tags, t.id))
}
