// @ts-check
/** @import { Member, Issue, LibraryAccess, Project } from './workspace-types.js' */

// Role strings are persisted in both databases. Keep the four original slots stable.
export const roles = ['项目管理员', '开发工程师', '测试工程师', '产品经理', '观察员']
export const assignableRoles = roles.slice(1)
const [admin, developer, tester, product] = roles

/** @param {string} role */
export function accessLevel(role) {
  switch (role) {
    case admin: return '管理'
    case tester: return '验收'
    case developer:
    case product: return '协作'
    default: return '只读'
  }
}

/** @param {Member} member */
export const isAdmin = (member) => member.role === admin

/** The server issues this capability only to the founding account. @param {Member} member */
export const canManageProductModels = (member) => isAdmin(member) && member.canAddProductModel === true

/** @param {Member} member */
export const hasWorkspaceAccess = (member) => isAdmin(member) || member.workspace === true

/** @param {Member} member @param {number} project */
export const hasAccess = (member, project) =>
  hasWorkspaceAccess(member) || member.projects?.includes(project) === true

/** @param {Member} member */
export const canCollaborate = (member) => accessLevel(member.role) !== '只读'

/** Project overrides can only reduce a role's permissions.
 * @param {Member} member @param {number} project @param {'issues' | 'tests'} area
 */
export function canWrite(member, project, area) {
  if ((area !== 'issues' && area !== 'tests') || !hasAccess(member, project) || !canCollaborate(member)) return false
  const limit = member.readOnly?.[project]
  return isAdmin(member) || limit === undefined ||
    (area === 'issues' ? limit === 'tests' : limit === 'issues')
}

/** @param {Member} member @param {number} project */
export const canWriteIssues = (member, project) => canWrite(member, project, 'issues')

/** @param {Member} member @param {number} project */
export const canWriteTests = (member, project) => canWrite(member, project, 'tests')

/** @param {Member['readOnly']} a @param {Member['readOnly']} b */
export function sameLimits(a, b) {
  return Object.keys(a ?? {}).length === Object.keys(b ?? {}).length &&
    Object.entries(a ?? {}).every(([id, limit]) => b?.[Number(id)] === limit)
}

/**
 * An explicit grant replaces project inheritance, never the role's write ceiling.
 * @param {Member} member
 * @param {Pick<Project, 'id' | 'libraryPolicy'>} project
 * @returns {LibraryAccess}
 */
export function libraryAccess(member, project) {
  if (isAdmin(member)) return 'maintain'
  const grant = project.libraryPolicy?.grants[member.id]
  if (grant === undefined) {
    if (!hasAccess(member, project.id)) return 'none'
    return canWriteTests(member, project.id) ? 'maintain' : 'read'
  }
  if (grant === 'read') return 'read'
  if (grant !== 'maintain') return 'none'
  return canCollaborate(member) ? 'maintain' : 'read'
}

/** @param {Member} member @param {Pick<Issue, 'reporter'> & {project?: number}} issue */
export const canAccept = (member, issue) =>
  (issue.project === undefined ? canCollaborate(member) : canWriteIssues(member, issue.project)) &&
  (isAdmin(member) || member.role === tester || issue.reporter === member.id)

export { canAccept as canAssignOwners }

/** @param {Member} member @param {Issue} source @param {Issue} primary */
export const canManageDuplicate = (member, source, primary) =>
  source.project === primary.project && hasAccess(member, source.project) &&
  canAccept(member, source) && canAccept(member, primary)

/** @param {Member} member @param {{ user: number }} file */
export const canDeleteAttachment = (member, file) =>
  canCollaborate(member) && (isAdmin(member) || file.user === member.id)

/**
 * Without a project this checks the role ceiling only. The server still checks
 * each actual target, never the caller-supplied project alone.
 * @param {Member} member
 * @param {unknown} kind
 * @param {number} [project]
 */
export function canChange(member, kind, project) {
  switch (kind) {
    case 'seen':
      return true
    case 'watch':
      return project === undefined || hasAccess(member, project)
    case 'create':
    case 'edit':
    case 'duplicate':
    case 'archivePlan':
    case 'comment':
      return project === undefined ? canCollaborate(member) : canWriteIssues(member, project)
    case 'testPlan':
    case 'baseline':
      return project === undefined ? canCollaborate(member) : canWriteTests(member, project)
    case 'testLibrary': // Explicit library grants are independent of project membership.
      return canCollaborate(member)
    case 'tag':
    case 'fault':
    case 'version':
    case 'project':
    case 'rename':
    case 'addProductModel':
    case 'manageProductModel': // The workspace transaction also checks the founding account.
      return isAdmin(member)
    default:
      return false
  }
}
