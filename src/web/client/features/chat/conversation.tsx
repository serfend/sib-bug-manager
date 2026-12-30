import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatMessage, ChatPage, ChatRoom, Outgoing } from './chat-model'
import type { ChatState } from './use-chat'
import { Thread } from './thread'

function redact(message: ChatMessage, id: number): ChatMessage {
  if (message.id === id) {
    const { sender, clientId, created } = message
    return { id, sender, clientId, created, text: '', recalled: true }
  }
  return message.reply?.id === id
    ? { ...message, reply: { ...message.reply, text: '', recalled: true } }
    : message
}

function merge(current: ChatPage, incoming: ChatPage, older: boolean): ChatPage {
  const first = current.messages[0]?.id
  // If the latest page no longer overlaps, don't show two disconnected ranges as continuous.
  if (!first || (!older && incoming.more && incoming.messages[0]?.id > current.messages.at(-1)!.id)) return incoming
  const items = new Map(current.messages.map((item) => [item.id, item]))
  for (const item of incoming.messages) {
    if (!items.get(item.id)?.recalled) items.set(item.id, item)
  }
  return {
    messages: [...items.values()].sort((a, b) => a.id - b.id),
    more: older || incoming.messages[0]?.id <= first ? incoming.more : current.more,
  }
}

type Props = {
  chat: ChatState
  room: ChatRoom
  writable: boolean
  visible: boolean
  focusId?: number
  locate: (id?: number) => void
}

export function Conversation({ chat, room, visible, writable, focusId, locate }: Props) {
  const { api, refresh } = chat
  const key = room.id
  const [initialUnread] = useState(room.unread)
  const [page, setPage] = useState<ChatPage>({ messages: [], more: false })
  const [error, report] = useState('')
  const [loading, wait] = useState(true)
  const [retry, reload] = useState(0)
  const [controller] = useState(() => new AbortController())
  const fetching = useRef(false)
  const seen = useRef(room.read[api.actor] || 0)
  const redactions = useRef(new Set<number>())
  const remove = useCallback((id: number) => {
    redactions.current.add(id)
    setPage((p) => ({ ...p, messages: p.messages.map((m) => redact(m, id)) }))
  }, [])
  useEffect(() => {
    function invalidate(event: Event) {
      const detail = (event as CustomEvent).detail
      if (detail?.project === api.project && detail.recalled) remove(detail.recalled)
      if (!detail?.project) reload((n) => n + 1)
    }
    window.addEventListener('sib-chat', invalidate)
    return () => {
      window.removeEventListener('sib-chat', invalidate)
      controller.abort()
    }
  }, [controller, remove, api])

  const load = useCallback(async (signal: AbortSignal, before?: number) => {
    if (before) {
      if (fetching.current) return
      fetching.current = true
    }
    try {
      const incoming = await api.history(key, before ? { before } : { around: focusId }, signal)
      if (signal.aborted) return
      for (const id of redactions.current) incoming.messages = incoming.messages.map((m) => redact(m, id))
      setPage((current) => merge(current, incoming, !!before))
      report('')
    } catch (reason) {
      if (!signal.aborted) report((reason as Error).message)
    } finally {
      if (!signal.aborted) wait(false)
      if (before) fetching.current = false
    }
  }, [api, key, focusId])
  const tail = focusId ? undefined : room.last
  useEffect(() => {
    const current = new AbortController()
    void load(current.signal)
    return () => current.abort()
  }, [load, tail?.id, tail?.recalled, retry])

  const file = useCallback((id: number, position?: number) => api.file(key, id, position), [api, key])
  const read = useCallback((id: number) => {
    if (!visible || document.hidden || focusId || !id || id <= Math.max(seen.current, room.read[api.actor] || 0)) return
    seen.current = id
    void api.read(key, id).then(refresh).catch(() => {
      if (seen.current === id) seen.current = 0
    })
  }, [visible, focusId, api, key, room.read, refresh])
  async function send(value: Outgoing) {
    const message = await api.send(key, value)
    setPage((current) => merge(current, { messages: [message], more: false }, false))
    refresh()
  }
  async function recall(id: number) {
    await api.recall(key, id)
    remove(id)
    refresh()
  }
  return <Thread room={room} {...page} loading={loading} error={error} writable={writable} initialUnread={initialUnread}
    older={() => { if (page.more) void load(controller.signal, page.messages[0]?.id) }}
    retry={() => reload((n) => n + 1)} file={file} read={read} send={send} recall={recall}
    focusId={focusId} locate={locate} latest={() => locate()} />
}
