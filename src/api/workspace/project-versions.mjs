// @ts-check
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
import { versionError, versionLimit, versionOrder, versionsFor } from '../../shared/project-versions.mjs'
import { check } from './workspace-rules.mjs'

/** @param {WorkspaceWriter} repository @param {Extract<Mutation, {kind: 'version'}>} input */
export function updateVersion(repository, input) {
  const projects = repository.getProjects()
  const project = projects.find((p) => p.id === input.project)
  check(project, '项目不存在', 404)
  const catalog = versionsFor(project.versionCatalog)
  check(input.rev === catalog.rev, '版本列表已更新，请核对后重试', 409)
  const items = catalog.items.slice()
  let defaultId = catalog.defaultId
  const creating = input.action === 'save' && input.id === undefined
  const id = creating ? items.length : input.id
  check(typeof id === 'number' && Number.isInteger(id) && (creating || items[id]), '无效的版本')
  const current = items[id]
  if (input.action === 'save') {
    check(!creating || items.length < versionLimit, '版本数量已达上限')
    check(!current?.archived, '请先恢复此版本')
    const error = versionError(input.name, items, id)
    check(!error, error)
    items[id] = { name: input.name.trim() }
  } else if (input.action === 'archive') {
    check(!current.archived, '版本已归档')
    items[id] = { ...current, archived: true }
    if (id === defaultId) {
      const next = versionOrder(catalog).find((index) => !items[index].archived)
      check(next !== undefined, '至少保留一个使用中的版本')
      defaultId = next
    }
  } else if (input.action === 'default') {
    check(!current.archived, '不能将已归档的版本设为默认')
    defaultId = id
  } else {
    check(input.action === 'restore' && current.archived, '无效的版本操作')
    items[id] = { name: current.name }
  }
  project.versionCatalog = { items, defaultId, rev: catalog.rev + 1 }
  repository.saveProjects(projects)
  return id
}
