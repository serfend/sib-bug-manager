// @ts-check
import { openSqliteRepository } from './sqlite/sqlite-repository.mjs'
import { createWorkspaceService } from './workspace/workspace-service.mjs'

export { check, hasAccess } from './workspace/workspace-rules.mjs'

/** @param {string} filename */
export function openStore(filename) {
  const repository = openSqliteRepository(filename, (repo) => {
    if (repo.hasWorkspace()) return
    repo.saveMembers([])
    repo.saveProjects([])
  })
  const { db, close, transaction, getMembers, getProjects, getSeen, listSeen, getIssue, saveIssue, get, set } = repository
  try {
    const { snapshot, mutate } = createWorkspaceService(repository)
    // Accounts and attachments share this connection and its synchronous transaction.
    return { snapshot, mutate, close, db, getMembers, getProjects, getSeen, listSeen, getIssue, saveIssue, transaction, get, set }
  } catch (error) {
    close()
    throw error
  }
}
