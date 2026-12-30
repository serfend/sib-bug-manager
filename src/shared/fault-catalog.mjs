// @ts-check
/** @import { FaultCatalog, FaultItem, FaultPreset } from './workspace-types.js' */

export const defaultPresetId = 1
export const presetNameLimit = 40
export const faultNameLimit = 120

/** @param {number} id @param {string} name @param {string[]} details */
function group(id, name, details) {
  return [{ id, name }, ...details.map((label, i) => ({ id: id + i + 1, name: label, groupId: id }))]
}

/** @type {FaultCatalog} */
export const initialFaultCatalog = {
  rev: 0, assignments: {},
  presets: [
    { id: defaultPresetId, name: '通用设备', overrides: [], items: [
      ...group(10, '电源故障', ['低电压重启', '无法开机', '充电异常', '待机功耗过高', '意外断电']),
      ...group(20, '显示故障', ['亮度异常', '屏幕闪烁', '黑屏', '显示花屏']),
      ...group(30, '通信故障', ['连接超时', '数据丢包', '连接中断', '配对失败']),
      ...group(40, '功能异常', ['功能失效', '输出异常', '状态不同步']),
      ...group(50, '性能问题', ['响应延迟', '运行卡顿', '资源占用过高']),
      ...group(60, '结构与外观', ['装配偏差', '表面划伤', '部件松动']),
      ...group(70, '环境适应性', ['高温异常', '低温异常', '防水失效']),
    ] },
    { id: 2, name: '硬件专项', parentId: 1, overrides: [], items: [
      { id: 80, groupId: 10, name: '电源纹波超标' },
      ...group(90, '传感器故障', ['零点漂移', '采样异常', '读数超差']),
      ...group(100, '接口故障', ['接触不良', '引脚短路', '接口松动']),
    ] },
    { id: 3, name: '软件专项', parentId: 1, overrides: [], items: [
      ...group(110, '系统异常', ['应用闪退', '系统无响应', '启动失败']),
      ...group(120, '升级故障', ['升级中断', '版本回退失败', '配置丢失']),
    ] },
  ],
}

/** @param {FaultCatalog} catalog @param {number} project */
export function projectPreset(catalog, project) {
  const id = catalog.assignments[project] ?? defaultPresetId
  return catalog.presets.find((p) => p.id === id) ?? catalog.presets[0]
}

/** @param {FaultCatalog} catalog @param {FaultPreset} preset */
export function presetChain(catalog, preset) {
  const chain = [preset]
  while (preset.parentId !== undefined) {
    const parent = catalog.presets.find((p) => p.id === preset.parentId)
    if (!parent || chain.includes(parent)) break
    chain.unshift(parent)
    preset = parent
  }
  return chain
}

/** @typedef {FaultItem & { source: number }} Entry */
/** @param {Entry[]} inherited @param {FaultPreset} preset */
function extend(inherited, preset) {
  const overrides = new Map(preset.overrides.map((o) => [o.id, o.name]))
  const hidden = new Set(preset.overrides.filter((o) => o.name === null).map((o) => o.id))
  const rows = [...inherited, ...preset.items.map((item) => ({ ...item, source: preset.id }))]
  return rows.filter((item) => !hidden.has(item.id) && !(item.groupId && hidden.has(item.groupId)))
    .map((item) => {
      const name = overrides.get(item.id)
      return name ? { ...item, name, source: preset.id } : item
    })
}

/** @param {FaultCatalog} catalog @param {FaultPreset} preset */
export function faultEntries(catalog, preset) {
  return presetChain(catalog, preset).reduce(extend, /** @type {Entry[]} */ ([]))
}

/** @param {FaultCatalog} catalog @param {FaultPreset} preset */
export function faultGroups(catalog, preset) {
  const entries = faultEntries(catalog, preset)
  const groups = entries.filter((e) => !e.groupId).map((e) => ({ ...e, details: /** @type {Entry[]} */ ([]) }))
  const byId = new Map(groups.map((g) => [g.id, g]))
  for (const entry of entries) if (entry.groupId) byId.get(entry.groupId)?.details.push(entry)
  return groups
}

/** @param {string} name @param {number} limit */
export function validFaultName(name, limit) {
  return typeof name === 'string' && !!name && name === name.trim() && name.length <= limit && !/[\x00-\x1f\x7f]/.test(name)
}

/** Check every descendant too: a parent edit may collide with local entries in another project.
 * @param {FaultCatalog} catalog @param {Set<number>} projects
 */
export function faultCatalogError(catalog, projects) {
  const invalid = '故障分类配置无效'
  if (!Number.isSafeInteger(catalog?.rev) || catalog.rev < 0 || !Array.isArray(catalog.presets) ||
      !catalog.assignments || typeof catalog.assignments !== 'object' || Array.isArray(catalog.assignments)) return invalid
  if (catalog.presets.length > 100) return '最多可创建 100 个预设'
  const names = new Set()
  const ids = new Set()
  const items = new Set()
  for (const p of catalog.presets) {
    if (!Number.isSafeInteger(p?.id) || p.id < 1 || ids.has(p.id) || !Array.isArray(p.items) ||
        !Array.isArray(p.overrides) || !validFaultName(p.name, presetNameLimit)) return invalid
    if (names.has(p.name.toLowerCase())) return '预设名称已存在'
    names.add(p.name.toLowerCase())
    ids.add(p.id)
    for (const item of p.items) {
      if (!Number.isSafeInteger(item?.id) || item.id < 1 || items.has(item.id) || !validFaultName(item.name, faultNameLimit) ||
          (item.groupId !== undefined && (!Number.isSafeInteger(item.groupId) || item.groupId < 1))) return invalid
      items.add(item.id)
    }
  }
  if (!ids.has(defaultPresetId) || Object.entries(catalog.assignments).some(([id, value]) =>
    String(Number(id)) !== id || !projects.has(Number(id)) || !ids.has(value))) return invalid
  for (const preset of catalog.presets) {
    if (preset.parentId !== undefined && !ids.has(preset.parentId)) return '父预设不存在'
    const chain = presetChain(catalog, preset)
    if (chain[0].parentId !== undefined) return '预设不能循环继承'
    if (chain.length > 10) return '预设继承不能超过 10 层'
    const inherited = chain.slice(0, -1).reduce(extend, /** @type {Entry[]} */ ([]))
    const inheritedIds = new Set(inherited.map((i) => i.id))
    const dependency = '「' + preset.name + '」仍有依赖原分类的修改，请先恢复继承或移除相关小类'
    for (const o of preset.overrides) {
      if (!o || !inheritedIds.delete(o.id)) return dependency
      if (o.name !== null && !validFaultName(o.name, faultNameLimit)) return invalid
    }
    const groups = new Set([...inherited, ...preset.items].filter((e) => !e.groupId).map((e) => e.id))
    if (preset.items.some((i) => i.groupId && !groups.has(i.groupId))) return dependency
    const rows = extend(inherited, preset)
    if (rows.length > 2000) return '每个预设最多可用 2000 项分类'
    const keys = new Set()
    for (const row of rows) {
      const key = (row.groupId ?? 0) + ':' + row.name.toLowerCase()
      if (keys.has(key)) return '「' + preset.name + '」中已有同名' + (row.groupId ? '小类' : '大类') + '「' + row.name + '」'
      keys.add(key)
    }
  }
  return ''
}
