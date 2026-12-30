// Keep the original route identifiers even when their display labels change.
const general = ['我的工作台', '业务管理', '业务配置', '项目概览', '缺陷跟踪', '缺陷管理',
  '测试验证', '测试计划', '用例库', '基线评审', '质量分析', '版本管理', '统计分析', '响应效率',
  '项目管理', '团队成员', '项目设置']
export const adminMenus = ['用户管理', '权限管理', '系统管理', '工具管理', '系统邮箱', '系统更新', '运维管理', '系统日志']
export const isMenuKey = (key) => general.includes(key) || adminMenus.includes(key)

export function validFavorites(keys) {
  return Array.isArray(keys) && keys.length <= general.length + adminMenus.length &&
    keys.every(isMenuKey) && new Set(keys).size === keys.length
}

export function updateFavorites(keys, { key, selected }) {
  if (!selected) return keys.filter((id) => id !== key)
  return keys.includes(key) ? keys : [...keys, key]
}
