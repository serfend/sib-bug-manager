// @ts-check
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
import { check, valid } from './workspace-rules.mjs'

/** @param {WorkspaceWriter} repository @param {Extract<Mutation, {kind: 'knowledge'}>} input @param {number} updated */
export function updateKnowledge(repository, input, updated) {
  const projects = repository.getProjects()
  const project = projects.find(p => p.id === input.project)
  check(project, '项目不存在', 404)
  const catalog = project.knowledge ??= { rev: 0, items: [] }
  check(input.rev === catalog.rev, '知识库已更新，请刷新后重试', 409)
  const current = catalog.items.find(row => row.id === input.id)
  check(current || (input.action === 'save' && input.id === undefined), '知识条目不存在', 404)
  // Use the catalog revision as a non-reusable ID for newly published notes.
  const id = current?.id ?? catalog.rev + 1
  if (input.action === 'remove') {
    catalog.items = catalog.items.filter(item => item.id !== id)
  } else {
    check(input.action === 'save' && valid(input.title, 120) && valid(input.detail, 3000), '请检查知识标题和处理建议')
    const title = input.title.trim()
    check(!catalog.items.some(row => row !== current && row.title.toLowerCase() === title.toLowerCase()), '已有同名知识条目', 409)
    const note = { id, title, detail: input.detail.trim(), updated, editor: input.actor }
    if (current) Object.assign(current, note)
    else {
      check(catalog.items.length < 300, '每个项目最多发布 300 条知识')
      catalog.items.push(note)
    }
  }
  catalog.rev++
  repository.saveProjects(projects)
  return id
}
