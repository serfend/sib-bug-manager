// @ts-check
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
import { legacyNames, tagError, tagLimit, tagsFor } from '../../shared/issue-tags.mjs'
import { check } from './workspace-rules.mjs'

/** @param {WorkspaceWriter} repository @param {Extract<Mutation, {kind: 'tag'}>} input */
export function updateTag(repository, input) {
  const projects = repository.getProjects()
  const project = projects.find((p) => p.id === input.project)
  check(project, '项目不存在', 404)
  const rev = project.tagCatalog?.rev ?? 0
  check(input.rev === rev, '标签已被其他成员修改，请核对后重试', 409)
  const tags = tagsFor(project.tagCatalog)
  const creating = input.action === 'save' && input.id === undefined
  const id = creating ? tags.length : input.id
  check(typeof id === 'number' && Number.isInteger(id) && id >= legacyNames.length &&
    (creating || tags[id]), '无效的标签')
  const current = tags[id]
  if (input.action === 'save') {
    check(!creating || tags.length - legacyNames.length < tagLimit, '标签数量已达上限')
    check(!current?.archived, '请先恢复此标签')
    const error = tagError(input.fields, tags, id)
    check(!error, error)
    const { name, color, description, parentId } = input.fields
    tags[id] = { id, name: name.trim(), color, description: description.trim(),
      ...(parentId !== undefined && { parentId }) }
  } else if (input.action === 'archive') {
    check(!current.archived, '标签已归档')
    check(!tags.some((tag) => tag.parentId === id && !tag.archived), '请先移动或归档子标签')
    tags[id] = { ...current, archived: true }
  } else {
    check(input.action === 'restore' && current.archived, '无效的标签操作')
    check(current.parentId === undefined || !tags[current.parentId].archived, '请先恢复上级标签')
    const { archived, ...restored } = current
    tags[id] = restored
  }
  project.tagCatalog = { rev: rev + 1, items: tags.slice(legacyNames.length) }
  repository.saveProjects(projects)
  return id
}
