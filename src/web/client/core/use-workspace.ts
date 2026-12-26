import { useEffect, useRef, useState } from 'react'
import { loadSessionStatus } from '../features/accounts/session'
import { apiFetch, apiPath } from './api'
import { createSyncClient, watchWorkspace } from './workspace-sync.mjs'
import type { Workspace } from './workspace'

export function useWorkspace() {
  const [data, set] = useState<Workspace>()
  const [online, connect] = useState(true)
  const [login, requireLogin] = useState(false)
  const [checking, check] = useState(true)
  const client = useRef<ReturnType<typeof createSyncClient> | null>(null)
  async function refresh() {
    await client.current?.refresh()
  }
  useEffect(() => {
    if (!checking) return
    const controller = new AbortController()
    const { signal } = controller
    let timer = 0
    async function identify() {
      try {
        const status = await loadSessionStatus(signal)
        if (signal.aborted) return
        requireLogin(!status.member)
        check(false)
        connect(true)
      } catch {
        if (!signal.aborted) {
          connect(false)
          timer = window.setTimeout(identify, 4000)
        }
      }
    }
    void identify()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [checking])
  useEffect(() => {
    if (checking || login) return
    const sync = createSyncClient({
      request: apiFetch,
      publish: set,
      online: connect,
      unauthorized() {
        requireLogin(true)
      },
    })
    client.current = sync
    const stop = watchWorkspace(
      () => new EventSource(apiPath('events'), { withCredentials: true }),
      sync.refresh,
    )
    window.addEventListener('focus', sync.refresh)
    window.addEventListener('online', sync.refresh)
    return () => {
      window.removeEventListener('focus', sync.refresh)
      window.removeEventListener('online', sync.refresh)
      stop()
      sync.close()
      client.current = null
    }
  }, [checking, login])
  return { data, online, refresh, login }
}
