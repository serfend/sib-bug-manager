import { useCallback, useEffect, useRef, useState } from 'react'
import type { MessageChange, MessageMark } from '../../../../shared/chat-types'
import type { ChatMessage, ChatPage, ChatRoom, Outgoing } from './chat-model'
import type { ChatState } from './use-chat'
import { Thread } from './thread'
import { AssistProvider } from './assist'

function applyChanges(page: ChatPage, changes: Map<number, MessageChange>): ChatPage {
  if (!changes.size) return page
  const messages: ChatMessage[] = []
  for (let message of page.messages) {
    const { id, sender, clientId, created, reply } = message
    const change = changes.get(id)
    if (change?.deleted) continue
    if (change?.recalled) {
      messages.push({ id, sender, clientId, created, text: '', recalled: true })
      continue
    }
    if (change && !message.recalled) message = change.assist ? { ...message, assist: change.assist }
      : { ...message, featured: change.featured, todo: change.todo }
    if (reply) {
      const target = changes.get(reply.id)
      if (target?.deleted) message = { ...message, reply: undefined }
      else if (target?.recalled) message = { ...message, reply: { ...reply, text: '', recalled: true } }
    }
    messages.push(message)
  }
  return { ...page, messages }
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
  active: boolean
  select: (id: string) => void
  focusId?: number
  locate: (id?: number) => void
}

export function Conversation({ chat, room, visible, writable, focusId, locate, active, select }: Props) {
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
  const seenTodo = useRef(0)
  const version = useRef(room.messageVersion ?? 0)
  const changes = useRef(new Map<number, MessageChange>())
  const apply = useCallback((updates: MessageChange[]) => {
    // Also apply these to any history request that was already in flight.
    for (const update of updates) {
      const old = changes.current.get(update.id)
      if (!old?.deleted && (!old?.recalled || update.deleted)) changes.current.set(update.id, update)
    }
    const snapshot = new Map(changes.current)
    setPage((p) => applyChanges(p, snapshot))
  }, [])
  useEffect(() => {
    if (focusId && changes.current.get(focusId)?.deleted) locate()
  }, [focusId, locate, page])
  useEffect(() => {
    const next = room.messageVersion ?? 0
    if (version.current >= next) return
    const current = new AbortController()
    void api.changes(key, version.current, current.signal).then((rows) => {
      if (current.signal.aborted) return
      version.current = next
      apply(rows)
    }).catch((reason) => {
      if (!current.signal.aborted) report((reason as Error).message)
    })
    return () => current.abort()
  }, [api, key, room.messageVersion, apply, retry])
  useEffect(() => {
    function invalidate(event: Event) {
      const detail = (event as CustomEvent).detail
      if (detail?.project === api.project && detail.recalled) apply([{ id: detail.recalled, recalled: true }])
      if (!detail?.project) reload((n) => n + 1)
    }
    window.addEventListener('sib-chat', invalidate)
    return () => {
      window.removeEventListener('sib-chat', invalidate)
      controller.abort()
    }
  }, [controller, apply, api])

  const load = useCallback(async (signal: AbortSignal, before?: number) => {
    if (before) {
      if (fetching.current) return
      fetching.current = true
    }
    try {
      const result = await api.history(key, before ? { before } : { around: focusId }, signal)
      if (signal.aborted) return
      const incoming = applyChanges(result, changes.current)
      setPage((current) => merge(current, incoming, !!before))
      report('')
    } catch (reason) {
      if (signal.aborted) return
      // A saved history target may have been deleted while this page was closed.
      if (focusId && !before && (reason as { status?: number }).status === 404) locate()
      else report((reason as Error).message)
    } finally {
      if (!signal.aborted) wait(false)
      if (before) fetching.current = false
    }
  }, [api, key, focusId, locate])
  const tail = focusId ? undefined : room.last
  useEffect(() => {
    const current = new AbortController()
    void load(current.signal)
    return () => current.abort()
  }, [load, tail?.id, tail?.recalled, retry])

  const file = useCallback((id: number, position?: number) => api.file(key, id, position), [api, key])
  const forwarded = useCallback((id: number, signal: AbortSignal) => api.forwarded(key, id, signal), [api, key])
  const todoVersion = room.alerts?.todoVersion ?? 0
  const read = useCallback((id: number) => {
    if (!visible || document.hidden || focusId || !id) return
    const todo = id === tail?.id && todoVersion > seenTodo.current ? todoVersion : undefined
    if (!todo && id <= Math.max(seen.current, room.read[api.actor] || 0)) return
    seen.current = Math.max(seen.current, id)
    if (todo) seenTodo.current = todo
    void api.read(key, id, todo).then(refresh).catch(() => {
      if (seen.current === id) seen.current = 0
      if (seenTodo.current === todo) seenTodo.current = 0
    })
  }, [visible, focusId, api, key, room.read, refresh, tail?.id, todoVersion])
  async function send(value: Outgoing) {
    const message = await api.send(key, value)
    setPage((current) => merge(current, { messages: [message], more: false }, false))
    refresh()
  }
  async function recall(id: number) {
    await api.recall(key, id)
    apply([{ id, recalled: true }])
    refresh()
  }
  async function remove(id: number) {
    apply([await api.delete(key, id)])
    refresh()
  }
  async function batch(operation: 'delete' | 'recall', ids: number[]) {
    try {
      apply(await api.batch(key, operation, ids))
    } finally { refresh() }
  }
  async function mark(id: number, change: MessageMark) {
    apply([await api.mark(key, id, change)])
    refresh()
  }
  return <AssistProvider chat={chat} room={room} enabled={active && writable && !focusId} select={select}
    messages={page.messages} apply={apply}>
    <Thread room={room} {...page} loading={loading} error={error} writable={writable} initialUnread={initialUnread}
      older={() => { if (page.more) void load(controller.signal, page.messages[0]?.id) }}
      retry={() => reload((n) => n + 1)} file={file} read={read} send={send} recall={recall}
    remove={remove} batch={batch} forwarded={forwarded} mark={writable && room.kind !== 'direct' ? mark : undefined}
      focusId={focusId} locate={locate} latest={() => locate()} />
  </AssistProvider>
}
