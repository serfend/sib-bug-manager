// @ts-check
/** @import { Member } from '../../shared/workspace-types.js' */
/** @import { IssueEvent, Mutation, MutationResult, Snapshot, WorkspaceReader, WorkspaceWriter, WorkspaceRepository } from './repository.js' */
import { hasWorkspaceAccess, isAdmin } from '../../shared/permissions.mjs'
import { defectWorkflows } from '../../shared/defect-workflow.mjs'
import { projectTree } from '../../shared/project-tree.mjs'
import { mutateIssues } from './issue-service.mjs'
import { updateSource } from './defect-sources.mjs'
import { updateKnowledge } from './knowledge.mjs'
import { updateProductModel } from './product-models.mjs'
import { updateTestPlan } from './test-plans.mjs'
import { updateLibrary } from './test-library.mjs'
import { scopedLibrary, shareLibraries } from './library-access.mjs'
import { updateBaseline } from './test-baselines.mjs'
import { updateTag } from './issue-tags.mjs'
import { updateVersion } from './project-versions.mjs'
import { scopedFaultCatalog, updateFaultCatalog } from './fault-catalog.mjs'
import { memberMenus, updateMenuCatalog } from './menu-catalog.mjs'
import { check, checkChange, hasAccess, isFoundingAdmin, valid } from './workspace-rules.mjs'

/** @param {Member[]} members @param {Set<number>} allowed */
function visibleMembers(members, allowed) {
  if (!allowed.size) return []
  return members.flatMap(({ readOnly, issueRules, ...member }) => {
    const projects = (member.projects ?? []).filter((id) => allowed.has(id))
    if (!hasWorkspaceAccess(member) && !projects.length) return []
    const limits = Object.entries(readOnly ?? {}).filter(([id]) => allowed.has(Number(id)))
    const rules = Object.entries(issueRules ?? {}).filter(([id]) => allowed.has(Number(id)))
    return [{ ...member, projects, ...(limits.length && { readOnly: Object.fromEntries(limits) }),
      ...(rules.length && { issueRules: Object.fromEntries(rules) }) }]
  })
}

/**
 * @param {WorkspaceWriter} repository
 * @param {Extract<Mutation, { kind: 'project' | 'rename' }>} input
 */
function updateWorkspace(repository, input) {
  const { name, parentId } = input
  const items = repository.getProjects()
  const target = input.kind === 'rename' ? items.find((p) => p.id === input.project) : undefined
  if (input.kind === 'rename') {
    check(target)
    if (input.baseName !== undefined) {
      check(valid(input.baseName, 18), '原项目名称无效')
      check(input.baseName === target.name, `项目名称已变更，最新名称为「${target.name}」，请确认后再提交`, 409)
    }
    if (input.baseParentId !== undefined) {
      check(input.baseParentId === null || Number.isSafeInteger(input.baseParentId), '原上级项目无效')
      check(input.baseParentId === (target.parentId ?? null), '上级项目已变更，请确认后再提交', 409)
    }
  }
  check(valid(name, 18) && !items.some((p) => p !== target && p.name === name.trim()), '名称无效或已存在')
  if (parentId != null) {
    check(projectTree(items, target?.id).some(({ project }) => project.id === parentId),
      '上级项目不存在，或选择了当前项目及其下级项目')
  }
  if (target) {
    const moved = parentId !== undefined && parentId !== (target.parentId ?? null)
    check(target.name !== name.trim() || moved, '项目设置未修改')
    target.name = name.trim()
    if (parentId === null) delete target.parentId
    else if (parentId !== undefined) target.parentId = parentId
  } else {
    const workflow = input.kind === 'project' ? input.workflow : undefined
    const defectProfile = input.kind === 'project' ? input.defectProfile : undefined
    check(workflow === undefined || (typeof workflow === 'string' && Object.hasOwn(defectWorkflows, workflow)),
      '项目工作流无效')
    check(defectProfile === undefined || defectProfile === 'gsx', '缺陷模板无效')
    items.push({ id: items.length + 1, name: name.trim(), ...(parentId != null && { parentId }),
      ...(workflow && workflow !== 'legacy' && { workflow }), ...(defectProfile && { defectProfile }) })
  }
  repository.saveProjects(items)
  return items.length
}

/**
 * @param {WorkspaceReader} repository
 * @param {Member | undefined} actor
 * @param {Snapshot['seen']} seen
 * @returns {Snapshot}
 */
export function readWorkspace(repository, actor, seen) {
  const scoped = actor && !isAdmin(actor)
  const all = repository.getProjects()
  const projects = all.filter((p) => !actor || hasAccess(actor, p.id))
  const allowed = new Set(projects.map((p) => p.id))
  const members = repository.getMembers()
  const directory = scoped ? visibleMembers(members, allowed) : members.slice()
  if (actor && isFoundingAdmin(actor, repository.getFounder?.())) {
    const index = directory.findIndex((m) => m.id === actor.id)
    if (index !== -1) directory[index] = { ...directory[index], founder: true, canAddProductModel: true }
  }
  if (actor && scoped) shareLibraries(actor, all, directory)
  // Only project the login onto visible members, never the account record or private profile.
  const logins = actor && repository.getMemberLogins?.()
  const faultCatalog = repository.getFaultCatalog?.()
  const roleCatalog = !scoped && repository.getRoleCatalog?.()
  const menuCatalog = repository.getMenuCatalog?.()
  return {
    actor: actor?.id,
    ...(roleCatalog && { roleCatalog }),
    ...(menuCatalog && { menuCatalog: scoped ? memberMenus(menuCatalog) : menuCatalog }),
    ...(faultCatalog && { faultCatalog: scoped ? scopedFaultCatalog(faultCatalog, projects) : faultCatalog }),
    members: logins ? directory.map(m => ({ ...m, login: logins.get(m.id) })) : directory,
    // An independently granted child must not reveal its hidden parent's ID.
    projects: projects.map(({ parentId, ...p }) => {
      const item = actor && scoped ? scopedLibrary(actor, p) : p
      return parentId !== undefined && allowed.has(parentId) ? { ...item, parentId } : item
    }),
    seen,
    // Repositories may narrow the query, but the service still enforces project visibility.
    issues: repository.listIssues(scoped ? [...allowed] : undefined).filter((i) => allowed.has(i.project)),
  }
}

/**
 * Called within the adapter's transaction, after acquiring any necessary locks.
 * @param {WorkspaceWriter} repository
 * @param {Mutation} input
 * @param {number} time
 * @param {IssueEvent[]} [events]
 * @returns {MutationResult}
 */
export function applyWorkspaceChange(repository, input, time, events) {
  const members = repository.getMembers()
  const user = members.find((m) => m.id === input.actor)
  check(user, '成员不存在', 403)
  checkChange(user, input.kind)
  check(input.kind === 'project' || !Object.hasOwn(input, 'workflow'), '只能在创建项目时指定工作流')
  check(input.kind === 'project' || !Object.hasOwn(input, 'defectProfile'), '只能在创建项目时指定缺陷模板')
  switch (input.kind) {
    case 'seen': {
      const { through = time } = input
      check(Number.isSafeInteger(through) && through >= 0 && through <= time, '已读时间无效')
      repository.setSeen(user.id, through)
      return
    }
    case 'project':
    case 'rename':
      return updateWorkspace(repository, input)
    case 'addProductModel':
    case 'manageProductModel':
      updateProductModel(repository, input, user)
      return
    case 'tag':
      return updateTag(repository, input)
    case 'defectSource':
      return updateSource(repository, input, user, time)
    case 'knowledge':
      return updateKnowledge(repository, input, time)
    case 'fault':
      return updateFaultCatalog(repository, input)
    case 'menu':
      return updateMenuCatalog(repository, input)
    case 'version':
      return updateVersion(repository, input)
    case 'testPlan':
      return updateTestPlan(repository, input, user, time)
    case 'testLibrary':
      return updateLibrary(repository, input, user, time)
    case 'baseline':
      return updateBaseline(repository, input, user, time)
    case 'create':
    case 'edit':
    case 'duplicate':
    case 'archivePlan':
    case 'watch':
    case 'comment':
      return mutateIssues(repository, input, { user, members, time, events })
    default:
      check(false, '不支持的操作', 403)
  }
}

/** @param {WorkspaceRepository} repository */
export function createWorkspaceService(repository, { now = () => Date.now() } = {}) {
  /** @param {Member} [actor] */
  function snapshot(actor) {
    const seen = actor ? { [actor.id]: repository.getSeen(actor.id) } : repository.listSeen()
    return readWorkspace(repository, actor, seen)
  }

  /** @param {Mutation} input @param {string} [_session] @param {IssueEvent[]} [events] */
  function mutate(input, _session, events) {
    return repository.transaction(() => applyWorkspaceChange(repository, input, now(), events))
  }

  return { snapshot, mutate }
}
