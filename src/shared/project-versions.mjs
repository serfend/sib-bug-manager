// @ts-check
/** @import { VersionCatalog, ProjectVersion } from './workspace-types.js' */
import { versions } from './workspace.mjs'

export const versionNameLimit = 48
export const versionLimit = 500
/** @type {VersionCatalog} */
const initial = { rev: 0, defaultId: 0, items: versions.map((name) => ({ name })) }

// The array index is persisted in issues, plans and views. Only reorder presentation IDs.
/** @param {VersionCatalog} [catalog] */
export const versionsFor = (catalog) => catalog ?? initial

/** @param {VersionCatalog} catalog */
export function versionOrder({ items }) {
  const ids = items.map((_, id) => id)
  return [...ids.slice(versions.length).reverse(), ...ids.slice(0, versions.length)]
}

/** @param {unknown} name @param {ProjectVersion[]} items @param {number} [id] */
export function versionError(name, items, id) {
  if (typeof name !== 'string' || !name.trim()) return '请输入版本名称'
  if (name.length > versionNameLimit) return '版本名称最多 ' + versionNameLimit + ' 个字符'
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) return '版本名称含无效字符'
  const key = name.trim().toLowerCase()
  const match = items.find((item, index) => index !== id && item.name.toLowerCase() === key)
  return match?.archived ? '该版本已归档，可在「已归档」中恢复' : match ? '版本名称已存在' : ''
}

/** @param {VersionCatalog} catalog */
export function validVersionCatalog(catalog) {
  const { items, rev, defaultId } = catalog ?? {}
  return Number.isSafeInteger(rev) && rev > 0 && Array.isArray(items) &&
    items.length >= versions.length && items.length <= versionLimit &&
    Number.isInteger(defaultId) && !!items[defaultId] && !items[defaultId].archived &&
    items.every((item) => item && !versionError(item.name, []) && item.name === item.name.trim() &&
      (item.archived === undefined || item.archived === true)) &&
    new Set(items.map((item) => item.name.toLowerCase())).size === items.length
}
