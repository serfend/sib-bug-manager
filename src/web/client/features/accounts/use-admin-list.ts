import { useEffect, useState } from 'react'
import { useApp } from '../../core/workspace'
import { request } from './session'

// Logins and account status are private to admin views, never part of workspace sync.
export function useAdminList<T>(path: string | undefined, revision: number) {
  const { directory } = useApp()
  const [items, setItems] = useState<T[]>()
  const [loading, setLoading] = useState(!!path)
  const [error, report] = useState('')
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    report('')
    request(path, undefined, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
      .then((data) => { if (!signal.aborted) setItems(data) })
      .catch(() => { if (!signal.aborted) report('加载失败，请刷新重试') })
      .finally(() => { if (!signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [path, directory, revision])
  return { items, loading, error }
}
