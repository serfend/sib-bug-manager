import { hasWorkspaceAccess } from '../../../../shared/permissions.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import type { Issue, Member, Project } from '../../core/workspace'
import type { Task } from '../today/tasks.mjs'

export type Branch = {
  project: Project
  parent?: Branch
  children: Branch[]
  depth: number
  tone: number
  members: number
  open: number
}

export function hierarchy(projects: Project[], directory: Member[], issues: Issue[]) {
  const byId = new Map<number, Branch>()
  const roots: Branch[] = []
  let levels = 0
  const shared = directory.filter(hasWorkspaceAccess).length
  for (const { project, depth } of projectTree(projects)) {
    const parent = project.parentId ? byId.get(project.parentId) : undefined
    const branch: Branch = { project, parent, depth, children: [], tone: parent?.tone ?? roots.length % 5,
      members: shared, open: 0 }
    byId.set(project.id, branch)
    const siblings = parent?.children ?? roots
    siblings.push(branch)
    levels = Math.max(levels, depth + 1)
  }
  for (const member of directory) {
    if (hasWorkspaceAccess(member)) continue
    for (const id of member.projects ?? []) {
      const branch = byId.get(id)
      if (branch) branch.members++
    }
  }
  for (const issue of issues) {
    const branch = byId.get(issue.project)
    if (branch && !issue.duplicateOf && issue.state !== 3) branch.open++
  }
  return { byId, roots, levels, branches: [...byId.values()] }
}

export function pathTo(branch: Branch) {
  const path: Branch[] = []
  for (let node: Branch | undefined = branch; node; node = node.parent) path.push(node)
  return path.reverse()
}

export function visibleBranches(branches: Branch[], collapsed: Set<number>, matches?: Branch[]) {
  if (!matches) {
    let hiddenBelow = Infinity
    return branches.filter(branch => {
      if (branch.depth > hiddenBelow) return false
      hiddenBelow = collapsed.has(branch.project.id) ? branch.depth : Infinity
      return true
    })
  }
  // Include each match's ancestors, even inside folded branches, without changing the saved folds.
  const included = new Set(matches)
  for (let i = branches.length - 1; i >= 0; i--) {
    const branch = branches[i]
    if (included.has(branch) && branch.parent) included.add(branch.parent)
  }
  return branches.filter(branch => included.has(branch))
}

export type QuickAccess = {
  current: number
  pins: Set<number>
  tasks: Map<number, Task[]>
  visit: (id: number, page?: string) => void
}

export type TreeProps = {
  branches: Branch[]
  selected: Branch
  filtered: boolean
  focusRequest: number
  quick?: QuickAccess
  collapsed: Set<number>
  choose: (branch: Branch) => void
  toggle: (branch: Branch) => void
}
