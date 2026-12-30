import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type TouchEvent } from 'react'

type Bounds = { left: number; top: number; width: number; height: number }
export const edges = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const
type Handle = typeof edges[number] | 'move'
type Gesture = { id: number; x: number; y: number; start: Bounds; handle: Handle }
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const sizes = {
  bounds: { minWidth: 350, minHeight: 410, width: 424, height: 604 },
  recent: { minWidth: 288, minHeight: 224, width: 340, height: 430 },
  dock: { minWidth: 54, minHeight: 54, width: 54, height: 54 },
}
type Slot = keyof typeof sizes

function viewport() {
  const visual = window.visualViewport
  const width = Math.round(visual?.width ?? innerWidth)
  const height = Math.round(visual?.height ?? innerHeight)
  const gap = width < 600 || height < 500 ? 6 : 12
  const left = Math.round(visual?.offsetLeft ?? 0) + gap
  const top = Math.round(visual?.offsetTop ?? 0) + gap
  return { left, top, right: left + width - 2 * gap, bottom: top + height - 2 * gap }
}
type Area = ReturnType<typeof viewport>

function restore(key: string): Bounds | undefined {
  try {
    const rect = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (rect && [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)) return rect
  } catch { /* Use the default placement. */ }
}

function fit(area: Area, rect: Bounds | undefined, slot: Slot, maximized: boolean): Bounds {
  const wide = area.right - area.left, high = area.bottom - area.top
  if (maximized) return { left: area.left, top: area.top, width: wide, height: high }
  const size = sizes[slot]
  const width = Math.min(wide, slot === 'dock' ? size.width : Math.max(size.minWidth, rect?.width ?? size.width))
  const height = Math.min(high, slot === 'dock' ? size.height : Math.max(size.minHeight, rect?.height ?? size.height))
  return {
    left: clamp(rect?.left ?? area.right - width - 12, area.left, area.right - width),
    top: clamp(rect?.top ?? area.bottom - height - 12, area.top, area.bottom - height),
    width, height,
  }
}

function adjust(area: Area, slot: Slot, start: Bounds, handle: Handle, dx: number, dy: number): Bounds {
  const { left, top, width, height } = start
  if (handle === 'move') return {
    left: clamp(left + dx, area.left, area.right - width),
    top: clamp(top + dy, area.top, area.bottom - height),
    width, height,
  }
  const { minWidth, minHeight } = sizes[slot]
  const right = left + width, bottom = top + height
  const x = handle.includes('w') ? clamp(left + dx, area.left, Math.max(left, right - minWidth)) : left
  const y = handle.includes('n') ? clamp(top + dy, area.top, Math.max(top, bottom - minHeight)) : top
  return {
    left: x, top: y,
    width: handle.includes('e') ? clamp(width + dx, minWidth, area.right - left) : right - x,
    height: handle.includes('s') ? clamp(height + dy, minHeight, area.bottom - top) : bottom - y,
  }
}

export function useWindowBounds(prefix: string, slot: Slot) {
  const [area, setArea] = useState(viewport)
  const [positions, save] = useState(() => ({
    dock: restore(prefix + '.dock'), recent: restore(prefix + '.recent'), bounds: restore(prefix + '.bounds'),
  }))
  const [full, maximize] = useState(false)
  const maximized = full && slot === 'bounds'
  const [preview, setPreview] = useState<Bounds>()
  const gesture = useRef<Gesture>(null)
  const moved = useRef(false)
  const bounds = preview ?? fit(area, positions[slot], slot, maximized)

  function cancel() {
    gesture.current = null
    setPreview(undefined)
  }
  useLayoutEffect(cancel, [slot])
  useLayoutEffect(() => {
    // Fit temporarily while the keyboard is open or the host window is smaller.
    const resize = () => { cancel(); setArea(viewport()) }
    window.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('scroll', resize)
    return () => {
      window.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('scroll', resize)
    }
  }, [])
  function commit(rect?: Bounds) {
    save({ ...positions, [slot]: rect })
    const key = prefix + '.' + slot
    try {
      if (rect) localStorage.setItem(key, JSON.stringify(rect))
      else localStorage.removeItem(key)
    } catch { /* The window still works without storage. */ }
  }
  function drag(handle: Handle, activate?: () => void) {
    function change(event: PointerEvent, done: boolean) {
      const g = gesture.current
      if (!g || g.id !== event.pointerId) return
      const dx = Math.round(event.clientX - g.x), dy = Math.round(event.clientY - g.y)
      // The avatar is both a drag handle and a button. Allow a little tap jitter.
      if (activate && !moved.current && Math.hypot(dx, dy) < 5) {
        if (done) cancel()
        return
      }
      moved.current = true
      const rect = adjust(area, slot, g.start, g.handle, dx, dy)
      if (!done) return setPreview(rect)
      cancel()
      if (dx || dy) commit(rect)
    }
    return {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (maximized || event.button !== 0 || !event.isPrimary || gesture.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        moved.current = false
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: bounds, handle }
      },
      onClick(event: MouseEvent) {
        if (!moved.current || !event.detail) activate?.()
      },
      onTouchEnd(event: TouchEvent) {
        if (!activate) return
        // Some browsers suppress the first synthetic click following a drag.
        event.preventDefault()
        if (!moved.current && !event.touches.length) activate()
      },
      onPointerMove: (event: PointerEvent) => change(event, false),
      onPointerUp: (event: PointerEvent) => change(event, true),
      onPointerCancel: (event: PointerEvent) => { if (gesture.current?.id === event.pointerId) cancel() },
      onLostPointerCapture: (event: PointerEvent) => { if (gesture.current?.id === event.pointerId) cancel() },
      onKeyDown(event: KeyboardEvent) {
        if (maximized || event.altKey || event.ctrlKey || event.metaKey) return
        const step = event.shiftKey ? 1 : 10
        const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0
        const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0
        if (!dx && !dy) return
        event.preventDefault()
        commit(adjust(area, slot, bounds, handle, dx, dy))
      },
    }
  }
  return { bounds, drag, maximized, toggle: () => maximize(!maximized), reset: () => {
    if (slot === 'bounds') maximize(false)
    commit()
  } }
}
