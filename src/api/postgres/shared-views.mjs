import { checkRevision, checkViewAccess, transferDepartments, viewResult, viewsTable } from '../workspace/shared-views.mjs'
import { founder, members, requireSession, teamWriter } from './team.mjs'
import { projectManagement } from '../../shared/menu-favorites.mjs'

export const sharedViewsSchema = viewsTable

export function postgresSharedViews(db) {
  const writeTeam = teamWriter(db)
  return (input, session) => {
    async function run(tx) {
      const actor = await requireSession(tx, session)
      const needsPlans = input.view?.planId || input.action === 'default'
      const project = input.project ? await tx.one(
        `SELECT id,workflow,"defectProfile","tagCatalog","versionCatalog",CASE WHEN $2 THEN "testPlans" END AS plans
          FROM projects WHERE id=$1`, [input.project, !!needsPlans]) : undefined
      checkViewAccess(actor, input, project, input.key === projectManagement ? await founder(tx) : undefined)
      if (project?.plans) project.testPlans = JSON.parse(project.plans)
      if (project?.tagCatalog) project.tagCatalog = JSON.parse(project.tagCatalog)
      if (project?.versionCatalog) project.versionCatalog = JSON.parse(project.versionCatalog)
      const rows = await tx.all('SELECT member,rev,payload FROM shared_views WHERE project=$1 AND member IN (0,$2)',
        [input.project, actor.id])
      const users = input.view?.filters?.owner || input.view?.filters?.reporter ||
        input.action === 'transfer' || input.departments ? await members(tx) : []
      const { result, write } = viewResult(rows, input, project, users)
      if (input.departments) result.departments = transferDepartments(actor, project, users,
        (await tx.one('SELECT data FROM department_catalog'))?.data)
      if (write) {
        const { project, member, rev, payload } = write
        // Do not upsert a stale rev=0 request over a concurrent first save.
        const saved = rev === 0
          ? await tx.one(`INSERT INTO shared_views(project,member,rev,payload) VALUES ($1,$2,1,$3)
              ON CONFLICT DO NOTHING RETURNING rev`, [project, member, payload])
          : await tx.one(`UPDATE shared_views SET payload=$3,rev=rev+1
              WHERE project=$1 AND member=$2 AND rev=$4 RETURNING rev`, [project, member, payload, rev])
        checkRevision(saved)
      }
      return result
    }
    return input.scope ? writeTeam(run, { changed: false }) : db.read(run)
  }
}
