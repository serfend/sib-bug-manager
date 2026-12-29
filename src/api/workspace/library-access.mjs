// @ts-check
/** @import { LibraryResults, LibrarySearch, LibraryVersion, Member, Project } from '../../shared/workspace-types.js' */
/** @import { Mutation } from './repository.js' */
import { canCollaborate, hasAccess, isAdmin, libraryAccess } from '../../shared/permissions.mjs'
import { check } from './workspace-rules.mjs'

/** @typedef {Extract<Mutation, { kind: 'testLibrary' }>} LibraryMutation */
/** @typedef {Pick<Project, 'id' | 'libraryPolicy'>} Scope */

/** @param {Member} actor @param {Scope | undefined} project @param {LibraryMutation} [input] */
export function requireLibrary(actor, project, input) {
  const access = project ? libraryAccess(actor, project) : 'none'
  check(project && access !== 'none', '用例库不存在或无权访问', 403)
  if (!input) return
  check(access === 'maintain', '无权维护用例库', 403)
  if (input.action === 'plan') check(hasAccess(actor, project.id), '项目不存在或无权访问', 403)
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
