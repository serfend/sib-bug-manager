import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { Sparkles } from 'lucide-react'
import { storageKey } from '../core/api'
import { SelectionGroup } from './controls'

const key = storageKey('sibMotion')
const system = matchMedia('(prefers-reduced-motion: reduce)')
const choices = [['system', '跟随系统'], ['on', '开启'], ['off', '关闭']] as const
type Mode = typeof choices[number][0]

function readMode(): Mode {
  try {
    const value = localStorage.getItem(key)
    if (value === 'on' || value === 'off' || value === 'system') return value
  } catch { /* Storage may be disabled in a private window. */ }
  return 'on'
}

const Motion = createContext<{
  mode: Mode; enabled: boolean; temporary: boolean; choose: (mode: Mode) => void
} | null>(null)

export function MotionProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState(readMode)
  const [reduced, setReduced] = useState(system.matches)
  const [temporary, setTemporary] = useState(false)
  const enabled = mode === 'system' ? !reduced : mode === 'on'
  useLayoutEffect(() => {
    const syncSystem = () => setReduced(system.matches)
    const syncTabs = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return
      setMode(readMode())
      setTemporary(false)
    }
    system.addEventListener('change', syncSystem)
    window.addEventListener('storage', syncTabs)
    return () => {
      system.removeEventListener('change', syncSystem)
      window.removeEventListener('storage', syncTabs)
    }
  }, [])
  useLayoutEffect(() => {
    // Set before paint, including portals mounted outside the React root.
    document.documentElement.dataset.motion = enabled ? 'on' : 'off'
  }, [enabled])

  function choose(next: Mode) {
    setMode(next)
    try {
      localStorage.setItem(key, next)
      setTemporary(false)
    } catch { setTemporary(true) }
  }
  return <Motion.Provider value={{ mode, enabled, temporary, choose }}>{children}</Motion.Provider>
}

export function useMotionLabel() {
  const { mode } = useContext(Motion)!
  return choices.find(([value]) => value === mode)![1]
}

export function MotionSettings() {
  const { mode, enabled, temporary, choose } = useContext(Motion)!
  return <section className="motion-settings">
    <h3><Sparkles size={16} />界面动效
      <small aria-live="polite">{temporary && '本次'}{enabled ? '已开启' : '已关闭'}</small>
    </h3>
    <SelectionGroup aria-label="界面动效">
      {choices.map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id}
        className={mode === id ? 'selected' : ''} onClick={() => choose(id)}>{label}</button>)}
    </SelectionGroup>
  </section>
}
