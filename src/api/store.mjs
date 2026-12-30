// @ts-check
/** @import { IssueEvent, Mutation } from './workspace/repository.js' */
import { openSqliteRepository } from './sqlite/sqlite-repository.mjs'
import { applyWorkspaceChange, createWorkspaceService } from './workspace/workspace-service.mjs'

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
    const { libraryPage, librarySearch } = repository
    const service = createWorkspaceService(repository)
    /** @param {Mutation} input @param {string} [session] @param {IssueEvent[]} [events] */
    function mutate(input, session, events) {
      if (['menu', 'fault', 'addProductModel', 'manageProductModel'].includes(input.kind)) return transaction(() => {
        repository.requireMember(input.actor, session)
        return applyWorkspaceChange(repository, input, Date.now(), events)
      })
      if (input.kind !== 'testLibrary') return service.mutate(input, session, events)
      return transaction(() => {
        const library = repository.libraryWriter(input.project ?? 0, input.actor, session)
        return applyWorkspaceChange({ ...repository, library }, input, Date.now(), events)
      })
    }
    // Accounts and attachments share this connection and its synchronous transaction.
    return { snapshot: service.snapshot, mutate, libraryPage, librarySearch, close, db, getMembers, getProjects,
      getFounder: repository.getFounder, getFaultCatalog: repository.getFaultCatalog, getRoleCatalog: repository.getRoleCatalog,
      getMenuCatalog: repository.getMenuCatalog,
      getSeen, listSeen, getIssue, saveIssue, transaction, get, set }
  } catch (error) {
    close()
    throw error
  }
}
