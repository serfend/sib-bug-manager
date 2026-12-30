// @ts-check
/** @import { FaultCatalog, FaultChange, Project } from '../../shared/workspace-types.js' */
/** @import { WorkspaceWriter } from './repository.js' */
import {
  defaultPresetId, faultCatalogError, faultEntries, faultNameLimit, initialFaultCatalog, presetNameLimit,
  projectPreset, validFaultName,
} from '../../shared/fault-catalog.mjs'
import { check } from './workspace-rules.mjs'

/** Non-admins receive only resolved lists, never hidden items or other projects' assignments.
 * @param {FaultCatalog} catalog @param {Project[]} projects @returns {FaultCatalog}
 */
export function scopedFaultCatalog(catalog, projects) {
  const assignments = Object.fromEntries(projects.map((p) => [p.id, projectPreset(catalog, p.id).id]))
  const used = new Set(Object.values(assignments))
  const presets = catalog.presets.filter((p) => used.has(p.id)).map((p) => ({
    id: p.id, name: p.name, overrides: [],
    items: faultEntries(catalog, p).map(({ source, ...item }) => item),
  }))
  return { rev: catalog.rev, presets, assignments }
}

/** @param {string} value @param {number} max */
function label(value, max) {
  check(typeof value === 'string' && validFaultName(value.trim(), max), '名称不能为空、超长或包含控制字符')
  return value.trim()
}

/** @param {WorkspaceWriter} repository @param {FaultChange} input */
export function updateFaultCatalog(repository, input) {
  const catalog = structuredClone(repository.getFaultCatalog() ?? initialFaultCatalog)
  check(input.rev === catalog.rev, '故障分类已更新，请重新打开后再提交', 409)
  const projects = new Set(repository.getProjects().map((p) => p.id))
  // Each commit creates at most one object; never recycle an ID referenced by child presets.
  const next = 1000 + ++catalog.rev
  const preset = catalog.presets.find((p) => p.id === input.presetId)
  let result = next
  if (input.action === 'preset') {
    const name = label(input.name, presetNameLimit)
    const parentId = input.parentId
    if (input.presetId === undefined) {
      catalog.presets.push({ id: next, name, parentId, items: [], overrides: [] })
    } else {
      check(preset, '预设不存在')
      check(preset.id !== defaultPresetId || parentId === undefined, '默认预设不能继承其他预设')
      preset.name = name
      preset.parentId = parentId
      result = preset.id
    }
  } else {
    check(preset, '预设不存在')
    result = preset.id
    if (input.action === 'removePreset') {
      check(preset.id !== defaultPresetId, '不能删除默认预设')
      check(!catalog.presets.some((p) => p.parentId === preset.id), '请先解除子预设的继承关系')
      check(!Object.values(catalog.assignments).includes(preset.id), '请先为关联项目应用其他预设')
      catalog.presets = catalog.presets.filter((p) => p !== preset)
    } else if (input.action === 'apply') {
      check(Array.isArray(input.projectIds) && input.projectIds.length &&
        input.projectIds.every((id) => projects.has(id)), '请选择有效项目')
      for (const id of input.projectIds) {
        if (preset.id === defaultPresetId) delete catalog.assignments[id]
        else catalog.assignments[id] = preset.id
      }
    } else {
      check(['save', 'remove', 'restore'].includes(input.action))
      const rows = faultEntries(catalog, preset)
      const item = rows.find((e) => e.id === input.id)
      const local = preset.items.find((e) => e.id === input.id)
      const override = preset.overrides.find((o) => o.id === input.id)
      if (input.action === 'restore') {
        check(override, '没有可恢复的修改')
        preset.overrides = preset.overrides.filter((o) => o !== override)
      } else if (input.action === 'save' && input.id === undefined) {
        const groupId = input.groupId
        check(groupId === undefined || rows.some((e) => e.id === groupId && !e.groupId), '故障大类不存在')
        preset.items.push({ id: next, name: label(input.name, faultNameLimit), groupId })
        result = next
      } else {
        check(item, '故障分类不存在')
        const name = input.action === 'save' ? label(input.name, faultNameLimit) : null
        if (!local) {
          if (override) override.name = name
          else preset.overrides.push({ id: item.id, name })
        } else if (name) local.name = name
        else preset.items = preset.items.filter((e) => e !== local && e.groupId !== local.id)
        result = item.id
      }
    }
  }
  const error = faultCatalogError(catalog, projects)
  check(!error, error)
  repository.saveFaultCatalog(catalog)
  return result
}
