import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { momentApi, type MomentNotice, type MomentPage } from './api'

export function useMomentInbox(actor: number, active: boolean, directory: { id: number }[]) {
  const peers = useMemo(() => directory.map(member => member.id).join(','), [directory])
  const api = useMemo(() => momentApi(actor), [actor])
  const [page, show] = useState<MomentPage<MomentNotice>>()
  const [error, fail] = useState('')
  useEffect(() => { show(undefined) }, [actor, peers])
  const request = useRef<AbortController | null>(null)
  const refresh = useCallback(async () => {
    request.current?.abort()
    const controller = request.current = new AbortController()
    try {
      const data = await api.notices(active ? 5 : 1, undefined, controller.signal)
      if (!controller.signal.aborted) {
        show(data)
        fail('')
      }
    } catch (e) {
      if (controller.signal.aborted) return
      if ([401, 403, 409].includes((e as { status: number }).status)) show(undefined)
      fail((e as Error).message)
    }
  }, [api, active])

  useEffect(() => {
    const check = () => { if (!document.hidden) void refresh() }
    let pending: number | undefined
    const schedule = (event: Event) => {
      if ((event as CustomEvent).detail === 'feed' || pending !== undefined) return
      pending = window.setTimeout(() => { pending = undefined; check() }, 160)
    }
    check()
    const timer = setInterval(check, active ? 30000 : 60000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('sib-moments', schedule)
    window.addEventListener('online', check)
    return () => {
      clearTimeout(pending)
      clearInterval(timer)
      window.removeEventListener('sib-moments', schedule)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', check)
      request.current?.abort()
    }
  }, [refresh, peers])

  async function read(target: { id: number } | { through: number }) {
    await api.read(target)
    await refresh()
  }

  return { page, error, refresh, read }
}

export type MomentInbox = ReturnType<typeof useMomentInbox>
