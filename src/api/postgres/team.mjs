/** @import { Member, Project, RoleDefinition } from '../../shared/workspace-types.js' */
/** @import { Transaction, TeamWriter } from './transaction.js' */
import { check, hasAccess } from '../workspace/workspace-rules.mjs'
import { readRoleCatalog, resolveRoles } from '../workspace/roles.mjs'

const memberFields = `
  m.id, m.name, m.role, m.workspace, m."readOnly", m."issueRules",
  ARRAY(SELECT project FROM member_projects WHERE member=m.id ORDER BY position) AS projects`

/** @param {Transaction} tx @returns {Promise<RoleDefinition[] | undefined>} */
export async function roleCatalog(tx) {
  const row = await tx.one('SELECT data FROM role_catalog')
  return row && readRoleCatalog(row.data)
}

/** @param {Transaction} tx @param {RoleDefinition[] | null} [catalog] @returns {Promise<Member[]>} */
export async function members(tx, catalog) {
  const rows = await tx.all('SELECT ' + memberFields + ',m.avatar FROM members m ORDER BY m.id')
  for (const row of rows) {
    if (!row.avatar) delete row.avatar
    if (!row.readOnly) delete row.readOnly
    if (!row.issueRules) delete row.issueRules
  }
  return resolveRoles(rows, catalog === undefined ? await roleCatalog(tx) : catalog)
}
/** @param {Transaction} tx */
export async function founder(tx) {
  /** @type {{ member: number } | undefined} */
  const row = await tx.one('SELECT member FROM accounts ORDER BY member LIMIT 1')
  return row?.member
}
/** @param {Transaction} tx @returns {Promise<Project[]>} */
export async function projects(tx) {
  const rows = await tx.all(`SELECT id,name,"parentId","testPlans","libraryRev","libraryPolicy",workflow,"defectProfile",
    baselines,"tagCatalog","productModels","productModelProfiles","versionCatalog","defectSources",knowledge
    FROM projects ORDER BY id`)
  return rows.map(({ id, name, parentId, testPlans, libraryRev, libraryPolicy, workflow, defectProfile,
    baselines, tagCatalog, productModels, productModelProfiles, versionCatalog, defectSources, knowledge }) => ({
    ...(knowledge && { knowledge: JSON.parse(knowledge) }),
    ...(defectSources && { defectSources: JSON.parse(defectSources) }),
    ...(versionCatalog && { versionCatalog: JSON.parse(versionCatalog) }),
    ...(productModels && { productModels: JSON.parse(productModels) }),
    ...(productModelProfiles && { productModelProfiles: JSON.parse(productModelProfiles) }),
    ...(tagCatalog && { tagCatalog: JSON.parse(tagCatalog) }),
    id, name, ...(parentId !== null && { parentId }), ...(testPlans && { testPlans: JSON.parse(testPlans) }),
    ...(libraryRev !== null && { libraryRev }), ...(workflow !== null && { workflow }),
    ...(libraryPolicy && { libraryPolicy: JSON.parse(libraryPolicy) }),
    ...(defectProfile !== null && { defectProfile }),
    ...(baselines && { baselines: JSON.parse(baselines) }),
  }))
}

/** @param {Transaction} tx @param {string} digest @returns {Promise<Member | undefined>} */
export async function current(tx, digest) {
  const actor = await tx.one(`SELECT ${memberFields}, (SELECT data FROM role_catalog) AS catalog
    FROM members m JOIN sessions s ON m.id=s.member
    WHERE s.digest=$1 AND s.expires>$2`, [digest, Date.now()])
  if (!actor) return
  if (actor.catalog) resolveRoles([actor], readRoleCatalog(actor.catalog))
  delete actor.catalog
  if (!actor.readOnly) delete actor.readOnly
  if (!actor.issueRules) delete actor.issueRules
  return actor
}

/** @param {Transaction} tx @param {string} digest @returns {Promise<Member>} */
export async function requireSession(tx, digest) {
  const actor = await current(tx, digest)
  check(actor, '登录已失效，请重新登录', 401)
  return actor
}

// A membership change must not race an assignment or a session recheck. Ordinary
// edits share this lock and serialize only on the selected issues, in id order.
/** @returns {TeamWriter} */
export function teamWriter(db) {
  return (work, { directory = false, changed = true, change = () => ({ directory: true }) } = {}) => db.write(async (tx) => {
    await tx.query(directory
      ? 'SELECT pg_advisory_xact_lock(1936286324, 2)'
      : 'SELECT pg_advisory_xact_lock_shared(1936286324, 2)')
    const result = await work(tx)
    if (typeof changed === 'function' ? changed(result) : changed) {
      // Unlike a sequence, this row advances in commit order and rolls back with the write.
      const { revision } = await tx.one('UPDATE settings SET revision=revision+1 RETURNING revision')
      await tx.query('INSERT INTO workspace_changes(revision,change) VALUES ($1,$2)', [revision, change(result)])
      await tx.query('DELETE FROM workspace_changes WHERE revision<=$1', [revision - 1024])
    }
    return result
  })
}

// Recheck the whole SSE audience in one read snapshot, not one transaction per
// stream. Missing history or directory changes require a refresh for all sessions.
async function eventAudience(tx, sessions, before, through) {
  const actors = await tx.all(`SELECT s.digest, ${memberFields}
    FROM members m JOIN sessions s ON m.id=s.member
    WHERE s.digest=ANY($1::text[]) AND s.expires>$2`, [sessions, Date.now()])
  const active = new Map(actors.map(({ digest, id, role, workspace, projects }) =>
    [digest, { id, role, workspace, projects, notify: true }]))
  if (!active.size || before === undefined) return active
  const changes = await tx.all(
    'SELECT change FROM workspace_changes WHERE revision>$1 AND revision<=$2', [before, through])
  if (changes.length !== through - before || changes.some(({ change }) => !change || change.directory))
    return active
  const seen = new Set(changes.map(({ change }) => change.seen))
  const ids = new Set(changes.flatMap(({ change }) => change.issues ?? []))
  const affected = ids.size
    ? await tx.all('SELECT DISTINCT project FROM issues WHERE id=ANY($1::int[])', [[...ids]])
    : []
  for (const actor of actors) {
    active.get(actor.digest).notify = seen.has(actor.id) || affected.some(({ project }) => hasAccess(actor, project))
  }
  return active
}

// The event distributor calls publish only after a successful write. Lost hints
// can be reconciled against the version committed in the same transaction.
export function eventTransport(db) {
  return {
    version: () => db.read(async (tx) => (await tx.one('SELECT revision FROM settings')).revision),
    audience: (...args) => db.read((tx) => eventAudience(tx, ...args)),
    listen: db.listen,
    publish: (origin) => db.write((tx) => tx.query("SELECT pg_notify('sibtrack_changes', $1)", [origin])),
  }
}
