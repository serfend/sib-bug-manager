import { useEffect, useRef, useState } from 'react'
import { updateFavorites, validFavorites } from '../../../../shared/menu-favorites.mjs'
import { storageKey } from '../../core/api'
import { preference, PreferenceError, usePristineEntry } from '../issues/view-preferences'

type Home = { pinned: boolean; rev: number; pending: boolean; favorites: string[] }
type Favorite = { key: string; selected: boolean }
const key = (actor: number) => storageKey('sibHome.' + actor)

function read(actor: number): Home {
  let pinned = false
  try {
    pinned = localStorage.getItem(key(actor)) === 'today'
    const raw = localStorage.getItem(key(actor) + '.sync')
    // A v1 pin can be imported only while the server has no explicit preference.
    if (!raw) return { pinned, rev: 0, pending: pinned, favorites: [] }
    const { pending, rev } = JSON.parse(raw)
    if (Number.isSafeInteger(rev) && rev >= 0) return { pinned, rev, pending: pending === true, favorites: [] }
  } catch { /* Browser storage may be unavailable. */ }
  return { pinned, rev: 0, pending: false, favorites: [] }
}

function cache(actor: number, value: Home) {
  try {
    if (value.pinned) localStorage.setItem(key(actor), 'today')
    else localStorage.removeItem(key(actor))
    localStorage.setItem(key(actor) + '.sync', JSON.stringify({ rev: value.rev, pending: value.pending }))
    return true
  } catch { return false }
}

async function load(actor: number, next?: Home, favorite?: Favorite): Promise<Home> {
  const change = next && { scope: 'home', rev: next.rev, ...(favorite
    ? { action: 'favorite', ...favorite } : { action: 'home', home: next.pinned ? 'today' : 'issues' }) }
  const { home } = await preference(actor, 0, change)
  if (!Number.isSafeInteger(home?.rev) || home.rev < 0 || !['today', 'issues'].includes(home.home))
    throw new PreferenceError('首页偏好格式无效')
  return { pinned: home.home === 'today', rev: home.rev, pending: false,
    favorites: validFavorites(home.favorites) ? home.favorites : [] }
}

export function useHomePreference(actor: number, enter: (today: boolean) => void, toast: (text: string) => void) {
  const [home, setHome] = useState(() => read(actor))
  const [savingHome, saving] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [queue, setQueue] = useState<Favorite[]>([])
  const pristine = usePristineEntry()
  const serial = useRef(0)

  async function sync(next: Home, manual: boolean) {
    const ticket = ++serial.current
    const active = () => ticket === serial.current
    let persisted = true
    if (manual) {
      setHome(next)
      persisted = cache(actor, next)
      saving(true)
    }
    try {
      let remote
      if (!manual) {
        remote = await load(actor)
        if (!active()) return
      }
      if (!remote || (next.pending && remote.rev === next.rev && remote.pinned !== next.pinned)) {
        try {
          remote = await load(actor, next)
        } catch (error) {
          if (!(error instanceof PreferenceError) || error.code !== 'VIEWS_CHANGED') throw error
          remote = await load(actor)
          // Another window may have changed only the menu, leaving the original pin intact.
          if (manual && active() && remote.pinned === home.pinned)
            remote = await load(actor, { ...remote, pinned: next.pinned })
        }
      }
      if (!active()) return
      setHome(remote)
      cache(actor, remote)
      if (!manual && pristine() && remote.pinned !== next.pinned) enter(remote.pinned)
      if (next.pending && remote.pinned !== next.pinned) toast('其他设备已更改首页，已同步最新偏好，请重新确认')
      else if (manual) toast(remote.pinned ? '已将我的工作台设为首页' : '已恢复缺陷管理首页')
    } catch (error) {
      if (!active() || !manual) return
      if (error instanceof PreferenceError && [401, 403, 409].includes(error.status)) {
        setHome(home)
        cache(actor, home)
        toast(error.message)
      } else if (persisted) toast('首页仅保存到本机，下次打开时重试同步')
      else {
        setHome(home)
        toast('无法保存首页偏好，请检查网络和浏览器存储设置')
      }
    } finally {
      if (active()) {
        saving(false)
        setLoaded(true)
      }
    }
  }

  useEffect(() => {
    void sync(home, false)
    return () => { serial.current++ }
  }, [actor])

  // Show all clicks immediately, but commit one key at a time against the shared account revision.
  const first = queue[0]
  useEffect(() => {
    if (!first || !loaded || savingHome) return
    let active = true
    async function save() {
      try {
        let remote
        try {
          remote = await load(actor, home, first)
        } catch (error) {
          if (!(error instanceof PreferenceError) || error.code !== 'VIEWS_CHANGED') throw error
          const latest = await load(actor)
          if (!active) return
          remote = await load(actor, latest, first)
        }
        if (!active) return
        if (home.pending && remote.rev === home.rev + 1) {
          remote.pinned = home.pinned
          remote.pending = true
        }
        setHome(remote)
        cache(actor, remote)
        toast(first.selected ? '已添加到收藏' : '已从收藏移除')
      } catch {
        if (active) toast('收藏未能保存，请稍后重试')
      } finally {
        if (active) setQueue((items) => items.slice(1))
      }
    }
    void save()
    return () => { active = false }
  }, [actor, first, home, loaded, savingHome])

  return { pinned: home.pinned, savingHome: savingHome || !!first,
    toggleHome: () => sync({ ...home, pinned: !home.pinned, pending: true }, true),
    favorites: queue.reduce<string[]>(updateFavorites, home.favorites),
    toggleFavorite: (key: string) => setQueue((items) => {
      const current = items.reduce<string[]>(updateFavorites, home.favorites)
      return [...items, { key, selected: !current.includes(key) }]
    }) }
}
