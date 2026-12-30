// @ts-check
/** @import { MenuCatalog, MenuEntry, MenuAction } from '../../shared/workspace-types.js' */
/** @import { WorkspaceWriter } from './repository.js' */
import { randomUUID } from 'node:crypto'
import {
  adminMenus, defaultMenus, fixedMenus, maxMenuLinks, menuEntries, menuGroups, menuLabelLimit, menuTitle,
} from '../../shared/menu-catalog.mjs'
import { toolLinkError } from '../../shared/team-tools.mjs'
import { check, valid } from './workspace-rules.mjs'

/** @param {MenuCatalog} catalog */
export function memberMenus(catalog) {
  const hidden = new Set(catalog.items.filter(item => item.hidden).map(item => item.key))
  for (const entry of defaultMenus) if (hidden.has(entry.parent)) hidden.add(entry.key)
  return { rev: catalog.rev, items: catalog.items.filter(item =>
    !adminMenus.includes(item.key) && !adminMenus.includes(item.parent) &&
    !(item.url && (item.hidden || hidden.has(item.parent)))) }
}

/** @param {MenuEntry[]} items @param {Extract<MenuAction, {action:'save'}>} input */
function save(items, input) {
  const { key, parent, url } = input
  const current = items.find(item => item.key === key)
  check(key === undefined || current, '找不到该菜单', 404)
  const label = typeof input.label === 'string' ? input.label.trim() : ''
  check(valid(label, menuLabelLimit) && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(label), '请输入 1 至 16 个字符的菜单名称')
  const reserved = ['收藏', '快捷访问', '项目信息']
  check(!reserved.includes(label) && ![...items, ...defaultMenus].some(item =>
    item.key !== key && menuTitle(item).toLowerCase() === label.toLowerCase()), '菜单名称已存在', 409)
  if (current && !current.url) {
    check(!fixedMenus.includes(current.key), '不能修改固定菜单')
    check(parent === undefined && url === undefined, '不能更改内置菜单的上级或地址')
    const original = { key: current.key, parent: current.parent }
    if (menuTitle(original) === label) delete current.label
    else current.label = label
    return
  }
  check(typeof parent === 'string' && Object.hasOwn(menuGroups, parent), '请选择有效的上级菜单')
  check(typeof url === 'string', '请输入菜单链接')
  const error = toolLinkError(url)
  check(!error, error)
  if (current) {
    if (current.parent !== parent) {
      items.splice(items.indexOf(current), 1)
      items.push(current)
    }
    Object.assign(current, { parent, label, url })
  } else {
    check(items.filter(item => item.url).length < maxMenuLinks, '自定义菜单数量已达上限')
    items.push({ key: 'link:' + randomUUID(), parent, label, url })
  }
}

/** @param {WorkspaceWriter} repository @param {MenuAction & {rev: number}} input */
export function updateMenuCatalog(repository, input) {
  const catalog = repository.getMenuCatalog()
  check(input.rev === (catalog?.rev ?? 0), '菜单已更新，请确认最新配置后重试', 409)
  const items = structuredClone(menuEntries(catalog))
  if (input.action === 'reset') {
    items.splice(0, items.length, ...defaultMenus)
  } else if (input.action === 'recover') {
    for (const item of items) {
      if (!fixedMenus.includes(item.key)) continue
      delete item.hidden
      delete item.disabled
    }
  } else if (input.action === 'save') {
    save(items, input)
  } else {
    const target = items.find(item => item.key === input.key)
    check(target, '找不到该菜单', 404)
    const index = items.indexOf(target)
    if (input.action === 'visibility') {
      check(typeof input.hidden === 'boolean', '菜单隐藏状态无效')
      if (input.hidden) target.hidden = true
      else delete target.hidden
    } else if (input.action === 'disable') {
      check(typeof input.disabled === 'boolean', '菜单禁用状态无效')
      if (input.disabled) target.disabled = true
      else delete target.disabled
    } else if (input.action === 'move') {
      check(input.direction === -1 || input.direction === 1, '排序方向无效')
      const siblings = items.filter(item => item.parent === target.parent)
      const other = siblings[siblings.indexOf(target) + input.direction]
      check(other, '不能移出当前分组')
      items[items.indexOf(other)] = target
      items[index] = other
    } else {
      check(input.action === 'delete' && target.url, '只能删除自定义菜单')
      items.splice(index, 1)
    }
  }
  repository.saveMenuCatalog({ rev: input.rev + 1, items })
  return input.rev + 1
}
