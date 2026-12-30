// A single poller per host. Stores claim due work and append notifications atomically.
export function startSuspensionScheduler(store, broadcast) {
  let stopped = false
  let timer
  let running
  async function scan() {
    let delay = 60000
    try {
      const issues = await store.wakeSuspensions()
      if (issues.length && !stopped) broadcast({ issues })
      if (issues.length === 100) delay = 1000
    } catch {
      console.error('挂起提醒检查失败，稍后重试')
    } finally {
      if (!stopped) timer = setTimeout(start, delay).unref()
    }
  }
  function start() { running = scan() }
  start()
  return () => {
    stopped = true
    clearTimeout(timer)
    return running
  }
}
