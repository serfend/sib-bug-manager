import { useEffect, useRef, useState } from 'react'
import { loadSessionStatus, type SessionStatus } from '../features/accounts/session'
import { apiFetch, apiPath } from './api'
import { createSyncClient, watchWorkspace } from './workspace-sync.mjs'
import type { Workspace } from './workspace'

type Session =
  | { phase: 'startup' | 'reauth' | 'active' }
  | { phase: 'login' | 'entering'; status: SessionStatus }

export function useWorkspace() {
  const [data, set] = useState<Workspace>()
  const [online, connect] = useState(true)
  const [session, setSession] = useState<Session>(() => ({
    phase: location.hash.startsWith('#invite=') ? 'reauth' : 'startup',
  }))
  const syncing = session.phase === 'entering' || session.phase === 'active'
  const client = useRef<ReturnType<typeof createSyncClient> | null>(null)
  async function refresh() {
    await client.current?.refresh()
  }
  function reconnect() {
    connect(true)
    setSession({ phase: 'reauth' })
  }
  function signedIn() {
    if (session.phase === 'login') setSession({ ...session, phase: 'entering' })
  }
  // Hash-only navigation doesn't remount the login or empty workspace screen.
  // After a project is open, the app handles navigation with its draft guard.
  const inProject = !!data?.projects.length
  useEffect(() => {
    if (inProject) return
    const follow = (event: HashChangeEvent) => {
      if (location.hash.startsWith('#invite=') || new URL(event.oldURL).hash.startsWith('#invite='))
        location.reload()
    }
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [inProject])
  useEffect(() => {
    if (session.phase !== 'startup' && session.phase !== 'reauth') return
    const controller = new AbortController()
    const { signal } = controller
    let timer = 0
    async function identify() {
      try {
        const status = await loadSessionStatus(signal)
        if (signal.aborted) return
        // An invitation must not start a sync for an existing browser session.
        const resume = session.phase === 'startup' && status.member
        setSession(resume ? { phase: 'active' } : { phase: 'login', status })
        connect(true)
      } catch {
        if (!signal.aborted) {
          connect(false)
          if (session.phase === 'startup') timer = window.setTimeout(identify, 4000)
        }
      }
    }
    void identify()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [session])
  useEffect(() => {
    if (!syncing) return
    const sync = createSyncClient({
      request: apiFetch,
      publish(next: Workspace | undefined) {
        set(next)
        // Keep the form locked until the first complete snapshot is ready.
        if (next) setSession((s) => (s.phase === 'entering' ? { phase: 'active' } : s))
      },
      online: connect,
      unauthorized: reconnect,
    })
    client.current = sync
    const stop = watchWorkspace(
      () => {
        const stream = new EventSource(apiPath('events'), { withCredentials: true })
        stream.addEventListener('moments', event => {
          window.dispatchEvent(new CustomEvent('sib-moments', { detail: event.data }))
        })
        stream.addEventListener('chat', (event) => {
          window.dispatchEvent(new CustomEvent('sib-chat', { detail: JSON.parse(event.data) }))
        })
        stream.addEventListener('open', () => window.dispatchEvent(new Event('sib-chat')))
        return stream
      },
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
  }, [syncing])
  return { data, online, refresh, session, signedIn, reconnect }
}
