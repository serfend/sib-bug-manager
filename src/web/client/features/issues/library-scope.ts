import { hasAccess, libraryAccess } from '../../../../shared/permissions.mjs'
import type { LibraryShare, Member, Project } from '../../../../shared/workspace-types'

export type LibraryScope = LibraryShare & { name: string; external: boolean }

// Never resolve an external library through the project tree, even for display.
export function libraryScopes(projects: Project[], user: Member) {
  const scopes = new Map<number, LibraryScope>()
  for (const project of projects) {
    if (!hasAccess(user, project.id)) continue
    const access = project.libraryAccess ?? libraryAccess(user, project)
    if (access === 'none') continue
    scopes.set(project.id, { id: project.id, access, external: false, libraryRev: project.libraryRev,
      name: '库 #' + project.id + ' · ' + project.name })
  }
  for (const share of user.libraryShares ?? []) {
    if (!hasAccess(user, share.id)) {
      scopes.set(share.id, { ...share, name: '共享库 #' + share.id, external: true })
    }
  }
  return scopes
}
