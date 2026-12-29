import { useEffect, useMemo, useState } from 'react'
import type { LibraryResults } from '../../../../shared/workspace-types'
import { apiFetch } from '../../core/api'
import { useApp } from '../../core/workspace'
import { libraryScopes } from '../issues/library-scope'
import { libraryIndex } from './search.mjs'

type Result = { request: object; data?: LibraryResults; error?: boolean }

export function useLibrarySearch(query: string, page: number) {
  const { projects, project, user } = useApp()
  const scopes = useMemo(() => libraryScopes(projects, user), [projects, user])
  const [attempt, retry] = useState(0)
  const [response, setResponse] = useState<Result>()
  // Scope identity invalidates the previous page synchronously on a directory change.
  const request = useMemo(() => {
    if (!query.trim() || !scopes.size) return
    const params = new URLSearchParams({ q: query.trim(), page: String(page), current: String(project.id) })
    return { url: 'test-library/search?' + params, actor: user.id }
  }, [query, scopes, page, project.id, user.id, attempt])
  useEffect(() => {
    setResponse(undefined)
    if (!request) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch(request.url, {
          cache: 'no-store', headers: { 'X-Sib-Actor': String(request.actor) },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        })
        if (!res.ok) throw Error()
        const data: LibraryResults = await res.json()
        if (!controller.signal.aborted) setResponse({ request, data })
      } catch {
        if (!controller.signal.aborted) setResponse({ request, error: true })
      }
    }, page === 1 ? 200 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [request])
  const result = response?.request === request ? response : undefined
  const items = useMemo(() => libraryIndex(result?.data?.items ?? [], scopes), [result, scopes])
  return { items, enabled: !!scopes.size, pending: !!request && !result, more: result?.data?.more,
    error: result?.error, retry: () => retry((n) => n + 1) }
}
