import { useEffect, useState } from 'react'
import type { SavedSchedule, Schedule } from '../../../../shared/calendar.mjs'
import type { HolidayMap } from '../../../../shared/holidays.mjs'
import { apiFetch } from '../../core/api'

export type SaveSchedule = (event: Schedule, original?: SavedSchedule, remove?: boolean) => Promise<void>

export function useSchedules(actor: number, from: string, to: string) {
  const [revision, reload] = useState(0)
  const [events, setEvents] = useState<SavedSchedule[]>([])
  const [holidays, setHolidays] = useState<HolidayMap>({})
  const [error, setError] = useState('')
  const refresh = () => reload(n => n + 1)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      try {
        const res = await apiFetch('calendar?' + new URLSearchParams({ from, to }), {
          signal, headers: { 'X-Sib-Actor': String(actor) },
        })
        const result = await res.json()
        if (signal.aborted) return
        if (!res.ok || !Array.isArray(result.events)) throw Error()
        setEvents(result.events)
        setHolidays(result.holidays ?? {})
        setError('')
      } catch {
        if (!signal.aborted) setError('个人日程加载失败')
      }
    }
    void load()
    const visible = () => { if (!document.hidden) refresh() }
    const timer = window.setInterval(visible, 60000)
    window.addEventListener('focus', visible)
    window.addEventListener('online', visible)
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('focus', visible)
      window.removeEventListener('online', visible)
    }
  }, [actor, from, to, revision])

  const save: SaveSchedule = async (event, original, remove) => {
    const action = remove ? 'delete' : original ? 'update' : 'create'
    const response = await apiFetch('calendar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...event, actor, action, id: original?.id, rev: original?.rev }),
    })
    if (!response.ok) {
      if (response.status === 409) refresh()
      throw Error((await response.json()).message || '日程保存失败')
    }
    const updated = await response.json()
    setEvents(current => [...current.filter(item => item.id !== updated.id), ...(remove ? [] : [updated])])
    refresh()
  }
  return { events, holidays, error, save, refresh }
}
