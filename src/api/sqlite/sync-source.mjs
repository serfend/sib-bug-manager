// @ts-check
/** @import { Member } from '../../shared/workspace-types.js' */
import { readWorkspace } from '../workspace/workspace-service.mjs'
import { hasAccess } from '../workspace/workspace-rules.mjs'

/** @param {ReturnType<typeof import('../store.mjs').openStore>} store */
export function sqliteSyncSource({ db, getMembers, getMemberLogins, getFounder, getProjects, getFaultCatalog, getRoleCatalog, getMenuCatalog, getSeen, listSeen, getIssue }) {
  /** @param {Member} [actor] */
  function metadata(actor) {
    const seen = actor ? { [actor.id]: getSeen(actor.id) } : listSeen()
    return readWorkspace({ getMembers, getMemberLogins, getFounder, getProjects, getFaultCatalog, getRoleCatalog, getMenuCatalog, listIssues: () => [] }, actor, seen)
  }
  const project = db.prepare('PRAGMA table_info(issues)').all().some((c) => c.name === 'project')
    ? 'project' : "json_extract(data, '$.project')"
  const keys = db.prepare(`SELECT id FROM issues WHERE id<=?
    AND ${project} IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT ?`)
  /** @param {Member | undefined} actor @param {number} before @param {number} count */
  function page(actor, before, count) {
    const projects = getProjects().filter((p) => !actor || hasAccess(actor, p.id)).map((p) => p.id)
    if (!projects.length) return []
    const max = before ? before - 1 : Number.MAX_SAFE_INTEGER
    return keys.all(max, JSON.stringify(projects), count).map(({ id }) => getIssue(Number(id)))
  }
  return { metadata, page, getSeen, getIssue }
}
