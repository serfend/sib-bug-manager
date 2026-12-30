// @ts-check
/** @import { Member, Issue, IssueAction, IssueLimit, LibraryAccess, Project, RoleDefinition, RolePermission, RolePermissions } from './workspace-types.js' */
/** @typedef {Pick<Issue, 'reporter'> & Partial<Pick<Issue, 'project' | 'owner' | 'owners'>>} IssueTarget */
import { ownerIds } from './issue-owners.mjs'

// Existing member and invitation records use the original names as stable IDs.
export const roles = ['项目管理员', '开发工程师', '测试工程师', '产品经理', '观察员']
export const assignableRoles = roles.slice(1)
const [admin, developer, tester, product] = roles

/** @param {string} id @param {RoleDefinition[]} [catalog] */
export const assignable = (id, catalog = defaultRoles) =>
  id !== admin && catalog.some((r) => r.id === id)

/** @param {Member} member */
export const isAdmin = (member) => member.role === admin

/** @param {Member} member */
export const isFounder = (member) => isAdmin(member) && member.founder === true

/** The server issues this capability only to the founding account. @param {Member} member */
export const canManageProductModels = (member) => isAdmin(member) && member.canAddProductModel === true

/** @param {Member} member */
export const hasWorkspaceAccess = (member) => isAdmin(member) || member.workspace === true

/** @param {Member} member @param {number} project */
export const hasAccess = (member, project) =>
  hasWorkspaceAccess(member) || member.projects?.includes(project) === true

/** @param {Pick<Member, 'role' | 'rolePermissions'>} member @param {'issues' | 'tests'} area */
export function canWriteArea(member, area) {
  const permissions = memberPermissions(member)
  return (area === 'issues' ? issueActionKeys : testPermissions).some((key) => permissions[key] === 'all' || permissions[key] === 'reported')
}

/** @param {Member} member */
export const canCollaborate = (member) => canWriteArea(member, 'issues') || canWriteArea(member, 'tests') ||
  memberPermissions(member).chat === 'all'

/** @param {Member} member @param {number} project */
export const canChat = (member, project) => hasAccess(member, project) && memberPermissions(member).chat === 'all' &&
  (isAdmin(member) || member.readOnly?.[project] !== 'all')

/** Project overrides can only reduce a role's permissions.
 * @param {Member} member @param {number} project @param {'issues' | 'tests'} area
 */
export function canWrite(member, project, area) {
  if ((area !== 'issues' && area !== 'tests') || !hasAccess(member, project) || !canWriteArea(member, area)) return false
  const limit = member.readOnly?.[project]
  return isAdmin(member) || limit === undefined ||
    (area === 'issues' ? limit === 'tests' : limit === 'issues')
}

/** @param {Member} member @param {number} project */
export const canWriteIssues = (member, project) => canWrite(member, project, 'issues')

/** @param {Member} member @param {number} project */
export const canWriteTests = (member, project) =>
  memberPermissions(member).testPlan === 'all' && canWrite(member, project, 'tests')

/** @param {Member} member @param {number} project */
export const canWriteBaselines = (member, project) =>
  memberPermissions(member).baseline === 'all' && canWrite(member, project, 'tests')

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
    return memberPermissions(member).testLibrary === 'all' && canWrite(member, project.id, 'tests') ? 'maintain' : 'read'
  }
  if (grant === 'read') return 'read'
  if (grant !== 'maintain') return 'none'
  return memberPermissions(member).testLibrary === 'all' ? 'maintain' : 'read'
}

// Stable keys are stored as sparse restrictions. An omitted action inherits the role.
export const issueActions = {
  create: ['新建缺陷', '填写初始内容；指派、优先级、标签和关联另行校验'],
  edit: ['编辑内容', '标题、描述、模块、版本、环境、型号、缺陷来源及扩展字段'],
  priority: ['调整优先级', '设置或更改缺陷优先级'],
  tags: ['修改标签', '添加或移除现有标签，不含标签目录管理'],
  assign: ['指派负责人', '领取、增减或更换负责人'],
  progress: ['开始处理', '进入处理中；自动领取还需指派权限'],
  resolve: ['提交验证', '转为待验证或已修复'],
  return: ['退回重做', '从待验证或已修复退回处理中，或从处理中退回待处理'],
  accept: ['缺陷验收', '验收关闭，或在看板流程中验收发布；须已提交方案'],
  reopen: ['重新打开', '离开已验收状态，或转为重新打开'],
  reject: ['拒绝缺陷', '转为已拒绝'],
  suspend: ['挂起缺陷', '转为挂起'],
  release: ['发布缺陷', '八状态流程中转为已发布'],
  comment: ['发表评论', '评论和提及项目成员'],
  upload: ['上传附件', '添加文件、截图及测量数据'],
  deleteAttachment: ['删除附件', '非管理员只能删除本人上传的附件'],
  linkTests: ['关联测试', '关联或解除测试计划、用例及执行记录'],
  sampleChange: ['样品变更', '维护样品变更内容与验证方式'],
  archivePlan: ['归档验证方案', '提交新方案或基于历史版本再次归档'],
  duplicate: ['归并重复缺陷', '归并与撤销均须有双方的归并权限'],
}
export const issueActionKeys = /** @type {IssueAction[]} */ (Object.keys(issueActions))

const testPermissions = /** @type {const} */ (['testPlan', 'baseline', 'testLibrary'])
/** @type {RolePermission[]} */
export const permissionKeys = [...issueActionKeys, ...testPermissions, 'chat']
/** @param {string} key */
export const scopedPermission = (key) => key === 'assign' || key === 'accept' || key === 'duplicate'

/** @type {RolePermissions} */
const allPermissions = Object.fromEntries(permissionKeys.map((key) => [key, 'all']))
/** @type {RolePermissions} */
const ownIssues = { ...allPermissions, assign: 'reported', accept: 'reported', duplicate: 'reported' }
/** @type {RoleDefinition[]} */
export const defaultRoles = roles.map((id) => ({
  id, name: id, description: '', parentId: null,
  permissions: id === admin || id === tester ? { ...allPermissions } :
    id === developer || id === product ? { ...ownIssues } : {},
}))

/** @param {RoleDefinition[]} catalog @param {string | null} id @returns {RoleDefinition[]} */
export function roleChain(catalog, id) {
  /** @type {RoleDefinition[]} */
  const chain = []
  while (id !== null) {
    const role = catalog.find((r) => r.id === id)
    if (!role || chain.includes(role) || (role.id === admin && chain.length)) return []
    chain.push(role)
    id = role.parentId
  }
  return chain
}

// An omitted key follows the parent; an explicit denial survives later parent edits.
/** @param {RoleDefinition[]} catalog @param {string | null} id @returns {RolePermissions} */
export function effectivePermissions(catalog, id) {
  if (id === admin) return allPermissions
  const result = /** @type {RolePermissions} */ ({})
  for (const role of roleChain(catalog, id).reverse()) {
    for (const key of permissionKeys) {
      const value = role.permissions[key]
      if (value === 'none') delete result[key]
      else if (value === 'all' || (value === 'reported' && scopedPermission(key))) result[key] = value
    }
  }
  return result
}

/** @param {Pick<Member, 'role' | 'rolePermissions'>} member @returns {RolePermissions} */
export function memberPermissions(member) {
  if (member.role === admin) return allPermissions
  return member.rolePermissions ?? defaultRoles.find((r) => r.id === member.role)?.permissions ?? {}
}

/** @param {RolePermissions | undefined} a @param {RolePermissions | undefined} b */
export const samePermissions = (a, b) => permissionKeys.every((key) => a?.[key] === b?.[key])

/** @param {string} field @returns {IssueAction} */
export function issueFieldAction(field) {
  switch (field) {
    case 'owner': case 'owners': case 'transferDepartment': return 'assign'
    case 'testLink': case 'testLinks': return 'linkTests'
    case 'priority': case 'tags': case 'sampleChange': return field
    default: return 'edit'
  }
}

/** @param {IssueAction} action @returns {IssueLimit[]} */
export function issueLimitOptions(action) {
  if (action === 'create' || action === 'deleteAttachment') return ['none']
  return ['reported', 'assigned', 'related', 'none']
}

/** @param {Member['issueRules']} a @param {Member['issueRules']} b */
export function sameIssueRules(a, b) {
  return Object.keys(a ?? {}).length === Object.keys(b ?? {}).length &&
    Object.entries(a ?? {}).every(([id, rules]) => {
      const other = b?.[Number(id)]
      return other && issueActionKeys.every((key) => rules[key] === other[key])
    })
}

/** @param {Member} member @param {IssueAction} action @param {number} [project]
 * @returns {IssueLimit | 'all' | 'both'} */
export function issueScope(member, action, project) {
  if (!Object.hasOwn(issueActions, action)) return 'none'
  if (isAdmin(member)) return 'all'
  const ceiling = memberPermissions(member)[action]
  if (ceiling !== 'all' && ceiling !== 'reported') return 'none'
  if (project !== undefined && !canWriteIssues(member, project)) return 'none'
  const limit = project === undefined ? undefined : member.issueRules?.[project]?.[action]
  if (limit !== undefined && !issueLimitOptions(action).includes(limit)) return 'none'
  if (limit === 'none') return 'none'
  if (ceiling === 'reported') {
    // A role downgrade must retain an existing assignee restriction as well.
    return limit === 'assigned' ? 'both' : 'reported'
  }
  return limit ?? 'all'
}

/** @param {Member} member @param {IssueAction} action @param {IssueTarget} issue */
export function canIssue(member, action, issue) {
  const scope = issueScope(member, action, issue.project)
  if (scope === 'all') return true
  if (scope === 'none') return false
  const reported = issue.reporter === member.id
  if (scope === 'reported') return reported
  const assigned = ownerIds({ owner: issue.owner ?? 0, owners: issue.owners }).includes(member.id)
  if (scope === 'both') return reported && assigned
  return scope === 'assigned' ? assigned : reported || assigned
}

/** @param {Member} member @param {Pick<Project, 'id' | 'defectProfile'>} project @param {boolean} [linked] */
export function canCreateIssue(member, project, linked = false) {
  const target = { project: project.id, reporter: member.id }
  return canIssue(member, 'create', target) &&
    (project.defectProfile !== 'gsx' || canIssue(member, 'assign', target)) &&
    (!linked || canIssue(member, 'linkTests', target))
}

/** @param {Member} member @param {IssueTarget} issue */
export const canEditIssueForm = (member, issue) =>
  canIssue(member, 'edit', issue) || canIssue(member, 'tags', issue) ||
  canIssue(member, 'sampleChange', issue) || canIssue(member, 'linkTests', issue)

/** @param {Member} member @param {IssueTarget} issue */
export const canAccept = (member, issue) => canIssue(member, 'accept', issue)

/** @param {Member} member @param {IssueTarget} issue */
export const canAssignOwners = (member, issue) => canIssue(member, 'assign', issue)

/** @param {Member} member @param {Issue} source @param {Issue} primary */
export const canManageDuplicate = (member, source, primary) =>
  source.project === primary.project && hasAccess(member, source.project) &&
  canIssue(member, 'duplicate', source) && canIssue(member, 'duplicate', primary)

/** @param {Member} member @param {{ user: number }} file @param {number} [project] */
export const canDeleteAttachment = (member, file, project) =>
  issueScope(member, 'deleteAttachment', project) !== 'none' && (isAdmin(member) || file.user === member.id)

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
    case 'defectSource':
      return issueScope(member, 'create', project) !== 'none' || issueScope(member, 'edit', project) !== 'none'
    case 'create':
    case 'duplicate':
    case 'archivePlan':
    case 'comment':
      return issueScope(member, kind, project) !== 'none'
    case 'edit': // Patch permissions depend on the actual fields and issue.
      return project === undefined ? canWriteArea(member, 'issues') : canWriteIssues(member, project)
    case 'testPlan':
      return project === undefined ? memberPermissions(member).testPlan === 'all' : canWriteTests(member, project)
    case 'baseline':
      return project === undefined ? memberPermissions(member).baseline === 'all' : canWriteBaselines(member, project)
    case 'testLibrary': // Explicit library grants are independent of project membership.
      return memberPermissions(member).testLibrary === 'all'
    case 'tag':
    case 'knowledge':
    case 'fault':
    case 'menu':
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
