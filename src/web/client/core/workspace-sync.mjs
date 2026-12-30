import { memberPermissions, sameIssueRules, sameLimits, samePermissions } from '../../../shared/permissions.mjs'

// Workspace issues are always ordered by descending id, including after replay.
function merge(data, { issues, projects, members, seen, faultCatalog, roleCatalog, menuCatalog }) {
  if (!issues?.length && !projects && !members && !seen && !menuCatalog) return data
  const next = { ...data }
  if (members) next.members = members
  if (roleCatalog) next.roleCatalog = roleCatalog
  if (menuCatalog) next.menuCatalog = menuCatalog
  if (faultCatalog) next.faultCatalog = faultCatalog
  if (seen) next.seen = { ...data.seen, ...seen }
  if (issues?.length) {
    const rows = data.issues.slice()
    for (const issue of issues) {
      let lo = 0
      let hi = rows.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (rows[mid].id > issue.id) lo = mid + 1
        else hi = mid
      }
      if (rows[lo]?.id === issue.id) rows[lo] = issue
      else rows.splice(lo, 0, issue)
    }
    next.issues = rows
  }
  if (projects) {
    next.projects = projects
    const visible = new Set(projects.map((p) => p.id))
    next.issues = next.issues.filter((issue) => visible.has(issue.project))
  }
  return next
}

function snapshotScope({ actor, members, projects }) {
  if (!actor || !Array.isArray(members) || !Array.isArray(projects)) return
  const member = members.find((m) => m?.id === actor)
  if (!member?.role || !projects.every((p) => Number.isSafeInteger(p?.id))) return
  return { member, visible: new Set(projects.map((p) => p.id)) }
}

function retainSnapshot(current, next) {
  if (current.actor !== next.actor) return
  const before = snapshotScope(current)
  const after = snapshotScope(next)
  if (!before || !after || before.visible.size !== after.visible.size) return
  if (!current.projects.every((p) => after.visible.has(p.id))) return
  // Apply permission changes immediately, but never expose the incoming first page.
  return before.member.role === after.member.role && samePermissions(memberPermissions(before.member), memberPermissions(after.member))
    && sameLimits(before.member.readOnly, after.member.readOnly)
    && sameIssueRules(before.member.issueRules, after.member.issueRules)
    ? current : { ...next, issues: current.issues }
}

export function createSyncClient({ request, publish, online, unauthorized }) {
  const controller = new AbortController()
  const { signal } = controller
  let cursor = ''
  let displayed
  let pending
  let legacy = false
  let retry

  function display(data) {
    if (data === displayed) return
    displayed = data
    publish(data)
  }

  async function get(path) {
    const response = await request(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) })
    if (response.status === 401 && !signal.aborted) {
      controller.abort()
      pending = displayed = undefined
      publish(undefined)
      unauthorized()
    }
    if (response.status === 404 && !legacy) {
      legacy = true
      return get('workspace')
    }
    if (!response.ok) throw Error('Workspace unavailable')
    return response.json()
  }

  async function pull() {
    let restarts = 0
    while (!signal.aborted) {
      const path = cursor ? 'sync?cursor=' + encodeURIComponent(cursor) : 'sync'
      const result = await get(legacy ? 'workspace' : path)
      if (signal.aborted) return
      if (legacy) {
        pending = undefined
        display(result)
        return
      }
      const { type, cursor: next, more, ...fields } = result
      if (!next || (more && next === cursor)) throw Error('Invalid sync cursor')
      let data = pending ?? displayed
      if (type === 'reset') {
        // A second reset must recheck the displayed scope, not the discarded pages.
        if (more && displayed) display(retainSnapshot(displayed, fields))
        // Non-sticky routing between independent journals can invalidate every page.
        // Fall back to a single authenticated snapshot instead of spinning forever.
        if (pending && more && ++restarts > 1) {
          legacy = true
          pending = undefined
          continue
        }
        data = fields
      } else if (type === 'page' && pending) {
        // Only unpublished arrays are ever mutated.
        data.issues.push(...fields.issues)
      } else if (type === 'delta' && data) {
        data = merge(data, fields)
      } else throw Error('Invalid sync response')
      cursor = next
      if (!more) {
        pending = undefined
        display(data)
        return
      }
      pending = data
    }
  }

  // Calls in flight share one trailing pull. A write completing during a GET
  // must wait for a GET that actually started after its commit.
  let tail = Promise.resolve()
  let queued
  function refresh() {
    if (!queued) {
      queued = tail = tail.then(async () => {
        queued = undefined
        clearTimeout(retry)
        try {
          await pull()
          if (!signal.aborted) online(true)
        } catch {
          if (!signal.aborted) {
            online(false)
            retry = setTimeout(refresh, 5000)
          }
        }
      })
    }
    return queued
  }
  return {
    refresh,
    close() {
      controller.abort()
      clearTimeout(retry)
    },
  }
}

// A successful HTTP poll does not imply that the stream has recovered.
export function watchWorkspace(openStream, refresh) {
  let events
  let poll
  let retry
  let cadence
  function polling(ms) {
    if (cadence === ms) return
    cadence = ms
    clearInterval(poll)
    poll = setInterval(refresh, ms)
  }
  function start() {
    try {
      events = openStream()
    } catch {
      retry = setTimeout(start, 10000)
      return
    }
    events.onopen = () => polling(60000)
    events.onmessage = refresh
    events.onerror = () => {
      polling(5000)
      if (events.readyState === 2) {
        void refresh()
        retry = setTimeout(start, 5000)
      }
    }
  }
  polling(5000)
  start()
  void refresh()
  return () => {
    clearInterval(poll)
    clearTimeout(retry)
    events?.close()
  }
}
