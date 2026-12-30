import { useEffect, useRef, useState } from 'react'
import { heartbeatEvery, idleAfter } from '../../../../shared/chat-presence.mjs'
import type { PresenceMode } from '../../../../shared/chat-types'
import type { ChatApi } from './chat-api'

// One lease per tab, independent of the open project and chat view. getRandomValues
// also works on local-network HTTP installations without crypto.randomUUID.
function clientId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export function usePresence(api: ChatApi, refresh: () => void) {
  const [client] = useState(clientId)
  const lastInput = useRef(Date.now())
  useEffect(() => {
    const controller = new AbortController()
    let timer: number, idle = false, sending = false, pending = false, suspended = false
    const elapsed = () => Math.min(idleAfter, Math.max(0, Date.now() - lastInput.current))
    async function pulse() {
      if (controller.signal.aborted || suspended) return
      if (sending) {
        pending = true
        return
      }
      clearTimeout(timer)
      sending = true
      const duration = elapsed()
      idle = duration >= idleAfter
      try {
        const result = await api.presence(client, { idle: duration }, controller.signal)
        if (!controller.signal.aborted && result.changed) refresh()
      } catch { /* Retry on the next pulse or reconnect. */ }
      finally {
        sending = false
        if (!controller.signal.aborted && !suspended) {
          // Wake precisely at the idle boundary even when the final input was
          // between two heartbeats. Automatic refreshes never count as activity.
          const delay = idle ? heartbeatEvery : Math.min(heartbeatEvery, idleAfter - elapsed())
          timer = window.setTimeout(pulse, pending ? 0 : delay)
          pending = false
        }
      }
    }
    function activity() {
      lastInput.current = Date.now()
      if (idle) {
        idle = false
        void pulse()
      }
    }
    function leave() {
      suspended = true
      clearTimeout(timer)
      void api.presence(client, { leave: true }).catch(() => {})
    }
    function resume() {
      suspended = false
      void pulse()
    }
    const inputs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'input']
    for (const event of inputs) window.addEventListener(event, activity, { capture: true, passive: true })
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', resume)
    window.addEventListener('online', resume)
    void pulse()
    return () => {
      controller.abort()
      clearTimeout(timer)
      for (const event of inputs) window.removeEventListener(event, activity, true)
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('online', resume)
    }
  }, [api, client, refresh])

  return async (mode: PresenceMode) => {
    lastInput.current = Date.now()
    await api.presence(client, { idle: 0, mode })
    refresh()
  }
}
