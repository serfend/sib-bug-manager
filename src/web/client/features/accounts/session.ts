import { apiFetch } from '../../core/api'

export type SessionStatus = { initialized: boolean; member?: number; setupKey: boolean; emailLogin?: boolean }

export async function loadSessionStatus(signal: AbortSignal): Promise<SessionStatus> {
  const response = await apiFetch('auth/status', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  })
  if (!response.ok) throw Error('Session status unavailable')
  return response.json()
}

export async function request(path: string, payload?: object, signal?: AbortSignal) {
  const response = await apiFetch(
    path,
    payload
      ? {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      : { signal },
  )
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.message || '暂时无法完成操作'), { code: result.code })
  return result
}

export async function signOut() {
  await request('auth/logout', {})
  location.replace('/team')
}
