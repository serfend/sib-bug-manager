import { checkRevision, checkViewAccess, transferDepartments, viewResult, viewsTable } from '../workspace/shared-views.mjs'
import { projectManagement } from '../../shared/menu-favorites.mjs'

export function sqliteViews(store, accounts) {
  const { db } = store
  db.exec(viewsTable)
  const read = db.prepare('SELECT member,rev,payload FROM shared_views WHERE project=? AND member IN (0,?)')
  const insert = db.prepare('INSERT INTO shared_views(project,member,rev,payload) VALUES (?,?,1,?)')
  const update = db.prepare('UPDATE shared_views SET rev=rev+1,payload=? WHERE project=? AND member=? AND rev=?')
  return (input, req) => store.transaction(() => {
    const actor = accounts.current(req)
    const project = input.project ? store.getProjects().find((p) => p.id === input.project) : undefined
    checkViewAccess(actor, input, project, input.key === projectManagement ? accounts.founder() : undefined)
    const rows = read.all(input.project, actor.id)
    const users = input.view || input.action === 'transfer' || input.departments ? store.getMembers() : []
    const { result, write } = viewResult(rows, input, project, users)
    if (input.departments) result.departments = transferDepartments(actor, project, users,
      db.prepare("SELECT data FROM workspace WHERE key='departmentCatalog'").get()?.data)
    if (write) {
      const { project, member, rev, payload } = write
      if (rev === 0) insert.run(project, member, payload)
      else checkRevision(update.run(payload, project, member, rev).changes === 1)
    }
    return result
  })
}
