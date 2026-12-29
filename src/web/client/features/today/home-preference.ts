import { useEffect, useRef, useState } from 'react'
import { storageKey } from '../../core/api'
import { preference, PreferenceError, usePristineEntry } from '../issues/view-preferences'

type Home = { pinned: boolean; rev: number; pending: boolean }
const key = (actor: number) => storageKey('sibHome.' + actor)

function read(actor: number): Home {
  let pinned = false
  try {
    pinned = localStorage.getItem(key(actor)) === 'today'
    const raw = localStorage.getItem(key(actor) + '.sync')
    // A v1 pin can be imported only while the server has no explicit preference.
    if (!raw) return { pinned, rev: 0, pending: pinned }
    const { pending, rev } = JSON.parse(raw)
    if (Number.isSafeInteger(rev) && rev >= 0) return { pinned, rev, pending: pending === true }
  } catch { /* Browser storage may be unavailable. */ }
  return { pinned, rev: 0, pending: false }
}

function cache(actor: number, value: Home) {
  try {
    if (value.pinned) localStorage.setItem(key(actor), 'today')
    else localStorage.removeItem(key(actor))
    localStorage.setItem(key(actor) + '.sync', JSON.stringify({ rev: value.rev, pending: value.pending }))
    return true
  } catch { return false }
}

async function load(actor: number, next?: Home): Promise<Home> {
  const change = next && { scope: 'home', action: 'home', home: next.pinned ? 'today' : 'issues', rev: next.rev }
  const { home } = await preference(actor, 0, change)
  if (!Number.isSafeInteger(home?.rev) || home.rev < 0 || !['today', 'issues'].includes(home.home))
    throw new PreferenceError('首页偏好格式无效')
  return { pinned: home.home === 'today', rev: home.rev, pending: false }
}

export function useHomePreference(actor: number, enter: (today: boolean) => void, toast: (text: string) => void) {
  const [home, setHome] = useState(() => read(actor))
  const [savingHome, saving] = useState(false)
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
      if (active()) saving(false)
    }
  }

  useEffect(() => {
    void sync(home, false)
    return () => { serial.current++ }
  }, [actor])
  return { pinned: home.pinned, savingHome,
    toggleHome: () => sync({ pinned: !home.pinned, rev: home.rev, pending: true }, true) }
}
