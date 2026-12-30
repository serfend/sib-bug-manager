// @ts-check
/** @import { LibraryResults, LibrarySearch, LibraryVersion, Member, Project } from '../../shared/workspace-types.js' */
/** @import { Mutation } from './repository.js' */
import { canChange, canWriteTests, hasAccess, isAdmin, libraryAccess } from '../../shared/permissions.mjs'
import { check } from './workspace-rules.mjs'

/** @typedef {Extract<Mutation, { kind: 'testLibrary' }>} LibraryMutation */
/** @typedef {Pick<Project, 'id' | 'libraryPolicy'>} Scope */

/** @param {Member} actor @param {Project[]} projects @param {Member[]} directory */
export function shareLibraries(actor, projects, directory) {
  const user = directory.find((m) => m.id === actor.id)
  if (!user) return
  for (const project of projects) {
    if (hasAccess(actor, project.id)) continue
    const access = libraryAccess(actor, project)
    if (access !== 'none') {
      (user.libraryShares ??= []).push({ id: project.id, access, libraryRev: project.libraryRev })
    }
  }
}

/** @param {Member} actor @param {Project} project @returns {Project} */
export function scopedLibrary(actor, project) {
  if (!project.libraryPolicy) return project
  const { libraryPolicy, ...visible } = project
  if (!Object.hasOwn(libraryPolicy.grants, actor.id)) return visible
  const access = libraryAccess(actor, project)
  if (access === 'none') delete visible.libraryRev
  return { ...visible, libraryAccess: access }
}

/** @param {Member} actor @param {Scope | undefined} project @param {LibraryMutation} [input] */
export function requireLibrary(actor, project, input) {
  const access = project ? libraryAccess(actor, project) : 'none'
  check(project && access !== 'none', '用例库不存在或无权访问', 403)
  if (!input) return
  if (input.action === 'access') check(isAdmin(actor), '仅管理员可设置库权限', 403)
  else check(access === 'maintain', '无权维护用例库', 403)
  if (input.action === 'plan') check(canWriteTests(actor, project.id), '项目不存在或无权修改测试计划', 403)
}

/** @param {Project} project @param {Member[]} members @param {Extract<LibraryMutation, { action: 'access' }>} input */
export function setLibraryAccess(project, members, input) {
  const member = members.find((m) => m.id === input.member)
  check(member && !isAdmin(member), '成员不存在或为管理员')
  const { access } = input
  check(['inherit', 'none', 'read', 'maintain'].includes(access), '库权限无效')
  check(access !== 'maintain' || canChange(member, 'testLibrary'), '该角色不可维护用例库')
  const policy = project.libraryPolicy ?? { grants: {}, rev: 0 }
  check(input.rev === policy.rev, '库权限已更新，请核对后重试', 409)
  check((policy.grants[member.id] ?? 'inherit') !== access, '库权限未修改')
  if (access === 'inherit') delete policy.grants[member.id]
  else policy.grants[member.id] = access
  policy.rev++
  project.libraryPolicy = policy
  return policy.rev
}

/** @param {Member} actor @param {Scope[]} projects */
export function readableLibraries(actor, projects) {
  return projects.filter((p) => libraryAccess(actor, p) !== 'none').map((p) => p.id)
}

export const librarySearchSize = 30

/** @param {LibrarySearch} query */
export function searchTerms({ q, page, current }) {
  check(typeof q === 'string' && q.trim() && q.length <= 160 && !q.includes('\0'), '搜索词无效')
  check(Number.isSafeInteger(page) && page > 0 && page <= 1000000, '无效的分页参数')
  const term = q.trim().toLowerCase()
  return { term, words: [...new Set(term.split(/\s+/))], current: current ?? 0,
    limit: librarySearchSize + 1, offset: (page - 1) * librarySearchSize }
}

/** @param {{ project: unknown; data: unknown }[]} rows @returns {LibraryResults} */
export function libraryResults(rows) {
  const items = rows.slice(0, librarySearchSize).map(({ project, data }) => {
    /** @type {LibraryVersion} */
    const { id, code, title, version, updated } = JSON.parse(String(data))
    return { project: Number(project), id, code, title, version, updated }
  })
  return { items, more: rows.length > items.length }
}
