// @ts-check
/** @import { Member } from '../../shared/workspace-types.js' */
/** @import { IssueEvent, Mutation, MutationResult, Snapshot, WorkspaceReader, WorkspaceWriter, WorkspaceRepository } from './repository.js' */
import { hasWorkspaceAccess, isAdmin } from '../../shared/permissions.mjs'
import { mutateIssues } from './issue-service.mjs'
import { check, checkChange, hasAccess, valid } from './workspace-rules.mjs'

/** @param {Member[]} members @param {Set<number>} allowed */
function visibleMembers(members, allowed) {
  if (!allowed.size) return []
  return members.flatMap((member) => {
    const projects = (member.projects ?? []).filter((id) => allowed.has(id))
    return hasWorkspaceAccess(member) || projects.length ? [{ ...member, projects }] : []
  })
}

/**
 * @param {WorkspaceWriter} repository
 * @param {Extract<Mutation, { kind: 'project' | 'rename' }>} input
 */
function updateWorkspace(repository, input) {
  const { name } = input
  const items = repository.getProjects()
  let target
  if (input.kind === 'rename') {
    target = items.find((p) => p.id === input.project)
    check(target)
    if (input.baseName !== undefined) {
      check(valid(input.baseName, 18), '原项目名称无效')
      check(input.baseName === target.name, `项目名称已变更，最新名称为「${target.name}」，请确认后再提交`, 409)
    }
  }
  check(valid(name, 18) && !items.some((p) => p.name === name.trim()), '名称无效或已存在')
  if (target) target.name = name.trim()
  else items.push({ id: items.length + 1, name: name.trim() })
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
  const projects = repository.getProjects().filter((p) => !actor || hasAccess(actor, p.id))
  const allowed = new Set(projects.map((p) => p.id))
  const members = repository.getMembers()
  return {
    actor: actor?.id,
    members: scoped ? visibleMembers(members, allowed) : members,
    projects,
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
    case 'create':
    case 'edit':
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
