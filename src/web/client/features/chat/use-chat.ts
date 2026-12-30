import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { storageKey } from '../../core/api'
import type { Member } from '../../core/workspace'
import { chatApi, type ChatApi } from './chat-api'
import { usePresence } from './use-presence'
import type { ChatRoom } from './chat-model'
import type { ContactProfile } from '../../../../shared/chat-types'

type Preferences = { pinned: string[]; muted: string[] }
function preferences(key: string): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '{}')
    if (Array.isArray(value.pinned) && Array.isArray(value.muted)) return value
  } catch { /* Local preferences are optional. */ }
  return { pinned: [], muted: [] }
}

type Inbox = { api: ChatApi; error?: string } & Partial<Awaited<ReturnType<ChatApi['list']>>>
export function useChat(project: number, actor: number, directory: Member[], active: boolean) {
  const api = useMemo(() => chatApi(project, actor), [project, actor])
  const key = storageKey('sibChat.' + actor + '.' + project)
  const [settings, setSettings] = useState(() => ({ key, value: preferences(key) }))
  const options = settings.key === key ? settings.value : preferences(key)
  const [data, setData] = useState<Inbox>({ api })
  const revision = useRef(0)
  const { rooms, error } = data.api === api ? data : { rooms: undefined, error: undefined }
  const refresh = useCallback(() => {
    window.dispatchEvent(new CustomEvent('sib-chat', { detail: { project } }))
  }, [project])
  const setPresence = usePresence(api, refresh)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let loading = false, pending = false
    let timer: number | undefined
    async function load() {
      if (loading) {
        pending = true
        return
      }
      loading = true
      const started = revision.current
      try {
        const result = await api.list(signal)
        if (!signal.aborted && revision.current === started) setData({ api, ...result })
      } catch (reason) {
        if (signal.aborted) return
        const denied = [401, 403, 404, 409].includes((reason as { status?: number }).status ?? 0)
        setData((old) => ({ ...(!denied && old.api === api ? old : { api }), error: (reason as Error).message }))
      } finally {
        loading = false
        if (!signal.aborted && pending) {
          pending = false
          schedule()
        }
      }
    }
    function schedule(event?: Event) {
      const target = (event as CustomEvent | undefined)?.detail?.project
      if ((target && target !== project) || timer !== undefined) return
      timer = window.setTimeout(() => { timer = undefined; void load() }, 70)
    }
    function changed(event: StorageEvent) {
      if (event.key === key) setSettings({ key, value: preferences(key) })
    }
    void load()
    window.addEventListener('sib-chat', schedule)
    window.addEventListener('focus', schedule)
    window.addEventListener('online', schedule)
    window.addEventListener('storage', changed)
    // Recover missed hints after sleep, a proxy disconnect or a lost database notification.
    const poll = window.setInterval(() => { if (!document.hidden) schedule() }, active ? 12000 : 60000)
    return () => {
      controller.abort()
      clearTimeout(timer)
      clearInterval(poll)
      window.removeEventListener('sib-chat', schedule)
      window.removeEventListener('focus', schedule)
      window.removeEventListener('online', schedule)
      window.removeEventListener('storage', changed)
    }
  }, [api, project, key, active, directory])

  function toggle(field: keyof Preferences, id: string) {
    const ids = options[field]
    const value = { ...options, [field]: ids.includes(id) ? ids.filter((item) => item !== id) : [id, ...ids] }
    setSettings({ key, value })
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Keep preferences in memory. */ }
  }
  const friends = data.api === api ? data.friends ?? [] : []
  const profiles = data.api === api ? data.profiles ?? {} : {}
  // Respect older device-only mutes until the first explicit contact setting.
  function profileFor(member: number): ContactProfile {
    const id = 'd-' + Math.min(actor, member) + '-' + Math.max(actor, member)
    return profiles[member] ?? {
      rev: 0, remark: '', phone: '', blocked: false, muted: options.muted.includes(id),
      hideMine: false, hideTheirs: false, chatOnly: false,
    }
  }
  async function saveProfile(member: number, profile: ContactProfile) {
    try {
      const next = await api.contactProfile(member, profile)
      revision.current++
      setData(current => current.api === api ? { ...current, profiles: { ...current.profiles, [member]: next } } : current)
    } finally {
      refresh()
    }
  }
  const requests = friends.filter(friend => friend.state === 'incoming').length
  const unread = rooms?.reduce((n, room) => n + (options.muted.includes(room.id) ? 0 : room.unread), requests) ?? 0
  async function friend(...args: Parameters<ChatApi['friend']>) {
    try {
      const next = await api.friend(...args)
      revision.current++
      setData(current => current.api === api ? { ...current, friends: next } : current)
    } finally {
      refresh()
    }
  }
  function upsert(room: ChatRoom) {
    revision.current++
    setData((current) => current.api !== api || !current.rooms ? current :
      { ...current, rooms: [room, ...current.rooms.filter((r) => r.id !== room.id)] })
  }
  return {
    api, rooms, enabled: data.enabled ?? rooms?.find((r) => r.kind === 'project')?.members ?? [],
    error, unread, refresh, upsert, ...options, friends, friend, requests, profiles, profileFor, saveProfile,
    togglePin: (id: string) => toggle('pinned', id),
    toggleMute: (id: string) => toggle('muted', id),
    presence: data.api === api ? data.presence : undefined, setPresence,
  }
}

export type ChatState = ReturnType<typeof useChat>
