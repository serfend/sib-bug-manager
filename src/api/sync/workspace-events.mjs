import { randomUUID } from 'node:crypto'

// A transport supplies a committed version, a dedicated subscription and, unless
// the database emits its own notifications, a publisher. Payloads are hints only.
export async function openWorkspaceEvents({
  transport,
  notify,
  pollMs = 5000,
  retryMs = 500,
  warn = (message) => console.warn(message),
}) {
  let closed = false
  if (!transport) {
    return {
      broadcast() { if (!closed) notify() },
      close() { closed = true },
    }
  }

  const instance = randomUUID()
  let version = await transport.version()
  let pending = false
  let checking
  function reconcile() {
    if (closed) return
    pending = true
    if (checking) return checking
    // Serialize reads, including a trailing read for commits during an in-flight check.
    checking = Promise.resolve().then(async () => {
      while (pending && !closed) {
        pending = false
        try {
          const next = await transport.version()
          if (!closed && next !== version) {
            await notify(version, next)
            version = next
          }
        } catch {
          warn('SibTrack: 事件版本核对失败，将重试')
        }
      }
      checking = undefined
    })
    return checking
  }

  let attempt = 0
  let retry, connecting, unsubscribe
  function connect() {
    let lost = false
    function disconnected() {
      if (closed || lost) return
      lost = true
      unsubscribe = undefined
      const delay = Math.min(retryMs * 2 ** attempt++, 30000)
      retry = setTimeout(connect, delay + Math.random() * delay * 0.2)
      retry.unref()
      warn('SibTrack: 事件监听断开，正在轮询并重连')
    }
    connecting = (async () => {
      try {
        const stop = await transport.listen((origin) => {
          if (!lost && origin !== instance) reconcile()
        }, disconnected)
        if (closed || lost) return await stop()
        unsubscribe = stop
        attempt = 0
        // LISTEN must be active *before* checking the gap, including first startup.
        reconcile()
      } catch {
        disconnected()
      }
    })()
  }
  connect()
  const poll = setInterval(reconcile, pollMs)
  poll.unref()

  const publications = new Set()
  function broadcast() {
    if (closed) return
    reconcile()
    if (!transport.publish) return
    const job = Promise.resolve()
      .then(() => transport.publish(instance))
      .catch(() => warn('SibTrack: 事件发送失败，将由轮询追平'))
      .finally(() => publications.delete(job))
    publications.add(job)
  }
  let closing
  function close() {
    if (closed) return closing
    closed = true
    clearInterval(poll)
    clearTimeout(retry)
    return closing = Promise.all([connecting, unsubscribe?.(), checking, ...publications])
  }
  return { broadcast, close }
}
