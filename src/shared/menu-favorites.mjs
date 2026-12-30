import { defaultMenus } from './menu-catalog.mjs'
export { adminMenus, projectManagement } from './menu-catalog.mjs'
export const isMenuKey = (key) => defaultMenus.some(item => item.key === key)

export function validFavorites(keys) {
  return Array.isArray(keys) && keys.length <= defaultMenus.length &&
    keys.every(isMenuKey) && new Set(keys).size === keys.length
}

export function updateFavorites(keys, { key, selected }) {
  if (!selected) return keys.filter((id) => id !== key)
  return keys.includes(key) ? keys : [...keys, key]
}
