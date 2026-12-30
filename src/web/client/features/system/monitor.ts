import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../../core/api'

export type Metric = 'cpu' | 'service' | 'memory' | 'disk' | 'receive' | 'send' | 'read' | 'write'
export type Values = Record<Metric, number | null>
export type Point = { from?: number; time: number; avg: Values; peak?: Values }
export type Snapshot = {
  host: { platform: string; arch: string; volume: string }
  latest: {
    time: number; values: Values; memoryTotal: number; available: number; rss: number
    diskTotal: number | null; diskFree: number | null; model?: string; loads: (number | null)[]
    uptime: number; serviceUptime: number
  }
  count: number; step: number; points: Point[]
  summary: { avg: Values; peak: Values; peakAt: Values }
}

export function useMonitor(actor: number, minutes: number, paused: boolean) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ data: Snapshot; actor: number; minutes: number }>()
  const [error, report] = useState('')
  const [loading, setLoading] = useState(true)
  const pending = useRef<AbortController>(null)
  const data = result?.actor === actor ? result.data : undefined
  const switching = result?.minutes !== minutes
  function refresh() { setRevision(n => n + 1) }
  useEffect(() => {
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    async function load() {
      setLoading(true)
      try {
        const response = await apiFetch('admin/resources?minutes=' + minutes, {
          headers: { 'X-Sib-Actor': String(actor) },
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        })
        if (signal.aborted) return
        if ([401, 403, 409].includes(response.status)) {
          setResult(undefined)
          report('登录状态或权限已变化，请刷新页面')
          return
        }
        if (!response.ok) throw Error()
        const data: Snapshot = await response.json()
        if (!signal.aborted) {
          setResult({ actor, minutes, data })
          report('')
        }
      } catch {
        if (!signal.aborted) report('暂时无法获取服务主机指标')
      } finally {
        if (pending.current === controller) pending.current = null
        if (!signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [actor, minutes, revision])
  // Freeze the current sample even if a poll is already in flight. Manual reloads still work.
  useEffect(() => {
    if (paused && data && !switching && pending.current) {
      pending.current.abort()
      setLoading(false)
    }
  }, [paused, data, switching])
  useEffect(() => {
    if (paused || loading || error && !result) return
    function onVisibility() { if (!document.hidden) refresh() }
    const timer = window.setInterval(onVisibility, 5000)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [paused, loading, error, result])
  return { data, loading, error, refresh, switching }
}

export const clock = (time: number) => new Date(time).toTimeString().slice(0, 8)
export const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
export function unitIndex(bytes: number) {
  return Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024))))
}
export function size(bytes: number, rate = false) {
  const index = unitIndex(bytes)
  const value = bytes / 1024 ** index
  return [value.toFixed(!index || value >= 100 ? 0 : value >= 10 ? 1 : 2), units[index] + (rate ? '/s' : '')]
}
export const format = (value: number | null, rate: boolean) =>
  value === null ? '—' : rate ? size(value, true).join(' ') : value.toFixed(value > 0 && value < 1 ? 2 : 1) + '%'

export function uptime(seconds: number) {
  if (seconds < 60) return Math.floor(seconds) + ' 秒'
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds / 3600) % 24
  return (days ? days + ' 天 ' : '') + (hours || days ? hours + ' 小时 ' : '') + Math.floor(seconds / 60) % 60 + ' 分'
}
