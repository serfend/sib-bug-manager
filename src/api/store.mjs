// @ts-check
/** @import { IssueEvent, Mutation } from './workspace/repository.js' */
import { openSqliteRepository } from './sqlite/sqlite-repository.mjs'
import { deliverReminders } from './workspace/suspension.mjs'
import { prepareTestImport, stageTestImport } from './workspace/test-data.mjs'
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
    const due = db.prepare(`SELECT id FROM issues WHERE extra LIKE '%"suspension":%'
      AND json_extract(extra,'$.suspension.next') <= ? AND json_extract(extra,'$.duplicateOf') IS NULL
      ORDER BY id LIMIT 100`)
    function wakeSuspensions(now = Date.now()) {
      return transaction(() => {
        const rows = due.all(now)
        if (!rows.length) return []
        const members = getMembers()
        const changes = repository.issueChanges ?? repository
        const ids = []
        for (const row of rows) {
          const issue = changes.getIssue(Number(row.id))
          if (issue && deliverReminders(issue, members, now)) {
            changes.saveIssue(issue)
            ids.push(issue.id)
          }
        }
        return ids
      })
    }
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
    /** @param {import('../shared/workspace-types.js').Member} actor
     * @param {import('../shared/workspace-types.js').TestImport} input @param {string} session @param {boolean} commit */
    function testData(actor, input, session, commit) {
      return transaction(() => {
        const member = repository.requireMember(actor.id, session)
        const projects = getProjects()
        const target = projects.find(p => p.id === input.project)
        const prepared = prepareTestImport(member, target, input)
        const library = repository.libraryWriter(input.project, member.id, session)
        const { project, additions, summary } = stageTestImport(prepared, library.byCode, input.revision, commit)
        if (commit) {
          for (const item of additions) library.append(item)
          repository.saveProjects(projects.map(p => p === target ? project : p))
        }
        return summary
      })
    }
    // Accounts and attachments share this connection and its synchronous transaction.
    return { snapshot: service.snapshot, mutate, wakeSuspensions, testData, libraryPage, librarySearch, close, db, getMembers, getProjects,
      getFounder: repository.getFounder, getFaultCatalog: repository.getFaultCatalog, getRoleCatalog: repository.getRoleCatalog,
      getMenuCatalog: repository.getMenuCatalog, getMemberLogins: repository.getMemberLogins,
      getSeen, listSeen, getIssue, saveIssue, transaction, get, set }
  } catch (error) {
    close()
    throw error
  }
}
