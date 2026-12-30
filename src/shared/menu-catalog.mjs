// @ts-check
/** @import { MenuCatalog, MenuEntry } from './workspace-types.js' */
import { toolLinkError } from './team-tools.mjs'

// Route keys are stable, even when a sidebar label or the default translation changes.
export const projectManagement = '项目关系'
export const projectArchitecture = '项目架构'
export const menuManagement = '菜单管理'
export const menuRoots = ['个人工作区', '项目导航']
export const menuGroups = {
  个人工作区: ['我的工作台', '日历', projectArchitecture, '朋友圈', '团队工具', '业务管理', '系统管理'],
  业务管理: [projectManagement, '用户管理', '部门管理', '权限管理', '业务配置', '知识库'],
  系统管理: [menuManagement, '系统配置', '工具管理', '系统邮箱', '系统更新', '运维管理', '系统日志'],
  系统配置: ['日历配置', '模型设置', '远程中继'],
  项目导航: ['项目概览', '即时沟通', '缺陷跟踪', '测试验证', '质量分析', '项目管理'],
  缺陷跟踪: ['缺陷管理', '缺陷来源', '转接预设'],
  缺陷来源: ['设计变更管理', '客诉管理'],
  测试验证: ['测试计划', '测试评审', '用例库', '基线评审'],
  质量分析: ['版本管理', '统计分析', '响应效率'],
  项目管理: ['团队成员', '项目设置'],
}
export const adminMenus = [projectManagement, '用户管理', '部门管理', '权限管理', '系统管理', ...menuGroups.系统管理, ...menuGroups.系统配置]
export const fixedMenus = ['系统管理', menuManagement]
export const maxMenuLinks = 40
export const menuLabelLimit = 16
/** @type {MenuEntry[]} */
export const defaultMenus = Object.entries(menuGroups).flatMap(([parent, keys]) => keys.map(key => ({ key, parent })))

/** @param {string} key */
export const pageTitle = key => key === projectManagement ? '项目管理' : key === '项目管理' ? '成员与设置' :
  key === '版本管理' ? '版本风险' : key === '团队成员' ? '项目成员' : key

/** @param {MenuEntry} item */
export const menuTitle = item => item.label ?? (item.key === '响应效率' ? '响应效率报表' : pageTitle(item.key))

// Merge newly shipped routes into saved layouts. A layout cannot reparent built-in routes.
/** @param {MenuCatalog} [catalog] @returns {MenuEntry[]} */
export function menuEntries(catalog) {
  if (!catalog) return defaultMenus
  const missing = new Map(defaultMenus.map(item => [item.key, item]))
  /** @type {MenuEntry[]} */
  const items = []
  for (const item of catalog.items) {
    const builtin = missing.get(item.key)
    if (builtin) {
      missing.delete(item.key)
      items.push({ ...builtin, ...(!fixedMenus.includes(item.key) && item.label && { label: item.label }),
        ...(item.hidden && { hidden: true }), ...(item.disabled && { disabled: true }) })
    } else if (item.key.startsWith('link:') && item.url && !toolLinkError(item.url) && Object.hasOwn(menuGroups, item.parent)) {
      items.push(item)
    }
  }
  return [...items, ...missing.values()]
}

/** @param {MenuEntry} item @param {MenuEntry[]} items @returns {MenuEntry[]} */
export function menuAncestors(item, items) {
  const parent = items.find(row => row.key === item.parent)
  return parent ? [parent, ...menuAncestors(parent, items)] : []
}

// Inherit both flags at navigation time, keeping each child's own preferences intact.
/** @param {MenuCatalog} [catalog] @returns {Map<string, MenuEntry>} */
export function navigationMenus(catalog) {
  const items = menuEntries(catalog)
  return new Map(items.map(item => {
    const path = [item, ...menuAncestors(item, items)]
    return [item.key, { ...item, hidden: path.some(row => row.hidden), disabled: path.some(row => row.disabled) }]
  }))
}
