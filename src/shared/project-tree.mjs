// @ts-check
/** @import { Project } from './workspace-types.js' */

/**
 * Preserve directory order within each level. Excluding a project also skips
 * its subtree, leaving only legal destinations for a move.
 * @param {Project[]} projects
 * @param {number} [exclude]
 */
export function projectTree(projects, exclude) {
  /** @type {Map<number | undefined, Project[]>} */
  const children = new Map()
  for (const project of projects) {
    if (project.id === exclude) continue
    const siblings = children.get(project.parentId) ?? []
    siblings.push(project)
    children.set(project.parentId, siblings)
  }
  /** @type {{ project: Project; depth: number }[]} */
  const result = []
  const stack = (children.get(undefined) ?? []).map((project) => ({ project, depth: 0 })).reverse()
  for (let row = stack.pop(); row; row = stack.pop()) {
    result.push(row)
    const branch = children.get(row.project.id) ?? []
    children.delete(row.project.id)
    for (let i = branch.length - 1; i >= 0; i--) {
      stack.push({ project: branch[i], depth: row.depth + 1 })
    }
  }
  return result
}
