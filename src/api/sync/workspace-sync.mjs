import { createHmac, randomBytes } from 'node:crypto'
import { hasAccess } from '../workspace/workspace-rules.mjs'

// Keep the journal free of request bodies, credentials and issue contents.
export function committedChange(input, result) {
  switch (input.kind) {
    case 'create':
      return { issues: [result] }
    case 'edit':
    case 'duplicate':
    case 'archivePlan':
    case 'comment':
    case 'watch':
      return { issues: input.targets.map(({ id }) => id) }
    case 'seen':
      return { seen: input.actor }
    case 'project':
    case 'rename':
    case 'tag':
    case 'fault':
    case 'menu':
    case 'version':
    case 'addProductModel':
    case 'manageProductModel':
    case 'testPlan':
    case 'defectSource':
    case 'knowledge':
    case 'testLibrary':
    case 'baseline':
      return { directory: true }
  }
}

// One instance per workspace. Call record only AFTER commit, before notifying SSE.
// A gap in an upstream feed must call record() to invalidate all outstanding cursors.
export function createWorkspaceSync(defaultSource, { historyLimit = 1024 } = {}) {
  const journal = new Map()
  let key = randomBytes(32)
  let head = 0

  function record(change) {
    if (!change || !(change.issues?.length || change.seen || change.directory)) {
      journal.clear()
      key = randomBytes(32)
      head = 0
      return
    }
    journal.set(++head, change)
    if (journal.size > historyLimit) journal.delete(head - historyLimit)
  }

  async function read(actor, { cursor, limit } = {}, source = defaultSource) {
    // A shared journal supplies all three from the same read transaction as the data.
    const shared = !!source.changesSince
    const upper = shared ? source.head : head
    const secret = shared ? source.key : key
    const size = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 100))
    // The authenticated principal, never a value from the URL, determines visibility.
    const scope = JSON.stringify(actor
      ? [actor.id, actor.role, actor.workspace === true, actor.projects, actor.readOnly, actor.issueRules, actor.rolePermissions] : null)
    function token(sequence, before = 0) {
      const prefix = sequence + '.' + before + '.'
      return prefix + createHmac('sha256', secret).update(prefix + scope).digest('base64url')
    }

    async function page(sequence, before) {
      const issues = await source.page(actor, before, size + 1)
      const more = issues.length > size
      if (more) issues.pop()
      // Keep the original high-water mark until all pages AND intervening commits are read.
      return {
        type: before ? 'page' : 'reset',
        ...(!before && { ...(await source.metadata(actor)), teamOnly: true }),
        issues,
        cursor: token(sequence, more ? issues.at(-1).id : 0),
        more: more || sequence !== upper,
      }
    }

    const [sequence, before] = typeof cursor === 'string' ? cursor.split('.', 2).map(Number) : []
    if (
      !Number.isSafeInteger(sequence) || !Number.isSafeInteger(before) ||
      sequence < upper - (shared ? historyLimit : journal.size) ||
      sequence > upper || cursor !== token(sequence, before)
    ) return page(upper, 0)
    if (before) return page(sequence, before)
    if (sequence === upper) return { type: 'delta', cursor }

    const changes = shared ? await source.changesSince(sequence) : null
    if (shared && changes.length !== upper - sequence) return page(upper, 0)
    const ids = new Set()
    const seen = new Set()
    let directory = false
    for (let n = sequence + 1; n <= upper; n++) {
      const change = shared ? changes[n - sequence - 1].change : journal.get(n)
      if (!change) return page(upper, 0)
      if (change.directory) directory = true
      if (change.seen && (!actor || actor.id === change.seen)) seen.add(change.seen)
      for (const id of change.issues ?? []) ids.add(id)
      // A very large backlog is cheaper to bootstrap in bounded pages.
      if (ids.size > 500) return page(upper, 0)
    }
    const result = { type: 'delta', cursor: token(upper) }
    if (directory) {
      const { members, projects, faultCatalog, roleCatalog, menuCatalog } = await source.metadata(actor)
      Object.assign(result, { members, projects, ...(faultCatalog && { faultCatalog }), ...(roleCatalog && { roleCatalog }),
        ...(menuCatalog && { menuCatalog }) })
    }
    for (const id of seen) (result.seen ??= {})[id] = await source.getSeen(id)
    if (!ids.size) return result
    const issues = source.getIssues
      ? await source.getIssues([...ids])
      : await Promise.all([...ids].map((id) => source.getIssue(id)))
    for (const issue of issues) {
      if (!issue) return page(upper, 0)
      if (!actor || hasAccess(actor, issue.project)) (result.issues ??= []).push(issue)
    }
    return result
  }

  return { read, record }
}
