import { hasAccess } from '../../shared/permissions.mjs'

// Only send invalidations. The sync endpoint authenticates and projects the
// actual data, including the initial refresh after an EventSource reconnect.
const sync = 'data: sync\n\n'
const expired = 'data: expired\n\n'
const ping = ': ping\n\n'

export function createEventStreams(accounts, audience) {
  const clients = new Set()
  let keepalive, stopped = false

  function send(res, frame) {
    if (!clients.has(res) || res.writableEnded || res.destroyed) return
    if (frame === expired) res.end(expired)
    // Don't accumulate an unbounded backlog for a stalled client.
    else if (!res.write(frame)) res.destroy()
  }

  function deliver(frame, before, through, project, members) {
    if (!clients.size) return
    const allowed = (actor) => (!project || hasAccess(actor, project)) && (!members || members.has(actor.id))
    if (audience) {
      const group = [...clients]
      const sessions = [...new Set(group.map((res) => res.req.sibSession))]
      return audience(sessions, before, through).then((active) => {
        for (const res of group) {
          if (!clients.has(res)) continue
          const actor = active.get(res.req.sibSession)
          if (actor?.id !== res.req.sibActor.id) send(res, expired)
          else if ((frame === ping || actor.notify) && allowed(actor)) send(res, frame)
        }
      })
    }
    // SQLite's session lookup is synchronous, as is embedded service shutdown.
    for (const res of clients) {
      const actor = accounts.current(res.req)
      if (actor?.id !== res.req.sibActor.id) send(res, expired)
      else if (allowed(actor)) send(res, frame)
    }
  }

  function connect(req, res) {
    if (stopped) return res.sendStatus(503)
    res.set({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    clients.add(res)
    res.once('close', () => {
      clients.delete(res)
      if (!clients.size) {
        clearInterval(keepalive)
        keepalive = undefined
      }
    })
    send(res, sync)
    keepalive ??= setInterval(async () => {
      try {
        await deliver(ping)
      } catch {
        // A failed database check isn't evidence of logout. Let clients reconnect.
        for (const client of clients) client.end()
      }
    }, 20000)
    keepalive.unref()
  }

  function endStreams() {
    stopped = true
    clearInterval(keepalive)
    for (const client of clients) client.end()
    clients.clear()
  }
  async function chat(project, members, recalled) {
    const frame = 'event: chat\ndata: ' + JSON.stringify({ project, recalled }) + '\n\n'
    await deliver(frame, undefined, undefined, project, members && new Set(members))
  }
  async function moments(members, feedOnly) {
    const frame = 'event: moments\ndata: ' + (feedOnly ? 'feed' : 'refresh') + '\n\n'
    await deliver(frame, undefined, undefined, undefined, members)
  }
  return { connect, endStreams, chat, moments, notify: (before, through) => deliver(sync, before, through) }
}
