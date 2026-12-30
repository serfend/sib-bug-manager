import { useEffect, useRef } from 'react'
import { apiFetch } from '../../core/api'
import type { Filter } from '../../core/workspace'

const linked = new WeakSet<Filter>()
export function projectLink(): Filter {
  const filter = {}
  linked.add(filter)
  return filter
}

// App consumes #project before mounting the destination list. Keep that intent
// on the exact filter object, never as part of the saved predicate.
export function usePristineEntry(initial?: Filter) {
  const pristine = useRef(!location.hash && !(initial && (linked.has(initial) || Object.keys(initial).length)))
  useEffect(() => {
    function cancel() { pristine.current = false }
    const events = ['pointerdown', 'keydown', 'input', 'change', 'hashchange', 'wheel']
    events.forEach((event) => window.addEventListener(event, cancel, true))
    return () => events.forEach((event) => window.removeEventListener(event, cancel, true))
  }, [])
  return () => pristine.current && !location.hash &&
    !document.activeElement?.matches('input, textarea, select, [contenteditable="true"]') &&
    !document.querySelector('[role="dialog"], dialog:modal')
}

export class PreferenceError extends Error {
  constructor(message: string, readonly status = 0, readonly code?: string) {
    super(message)
  }
}

export async function preference(actor: number, project: number, change?: object, mode?: 'transfers' | 'departments') {
  try {
    const query = new URLSearchParams({ project: String(project) })
    if (mode) query.set('transfers', '1')
    if (mode === 'departments') query.set('departments', '1')
    const response = await apiFetch('shared-views' + (change ? '' : '?' + query), {
      headers: { 'X-Sib-Actor': String(actor), ...(change && { 'Content-Type': 'application/json' }) },
      method: change ? 'POST' : 'GET',
      body: change ? JSON.stringify({ ...change, actor, project }) : undefined,
      keepalive: !!change && !project,
      signal: AbortSignal.timeout(8000),
    })
    if (response.status === 404 && !change) throw new PreferenceError('当前服务不支持偏好同步', 404)
    const data = await response.json()
    if (!response.ok) throw new PreferenceError(data.message || '同步失败', response.status, data.code)
    if (data?.actor !== actor || data?.project !== project) throw new PreferenceError('登录身份或项目已变化', 401)
    return data
  } catch (error) {
    if (error instanceof PreferenceError) throw error
    throw new PreferenceError('暂时无法连接偏好服务')
  }
}
