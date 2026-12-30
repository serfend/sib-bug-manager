import { useState, useSyncExternalStore } from 'react'
import { chatLimits, chatPageKeys, isChatCardRef } from '../../../../shared/chat-content.mjs'
import { storageKey } from '../../core/api'
import type { Outgoing, ThreadProps } from './chat-model'

type Draft = Outgoing & { busy?: boolean; error?: string }
export const freshId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
  (n) => n.toString(16).padStart(2, '0')).join('')
const blank = () => ({ text: '', clientId: freshId() })

function restore(key: string): Draft {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (typeof data?.text === 'string' && data.text.length <= chatLimits.text) return {
      text: data.text,
      clientId: /^[a-f0-9]{32}$/.test(data.clientId) ? data.clientId : freshId(),
      replyTo: Number.isSafeInteger(data.replyTo) ? data.replyTo : undefined,
      issue: Number.isSafeInteger(data.issue) ? data.issue : undefined,
      page: chatPageKeys.includes(data.page) ? data.page : undefined,
      card: isChatCardRef(data.card) ? data.card : undefined,
    }
  } catch { /* Session storage can be disabled. */ }
  return blank()
}

// An upload can finish while another room is open. Keep its state, including
// the idempotency key for retries, attached to the original room only.
const pending = new Map<string, ReturnType<typeof createDraft>>()
function createDraft(key: string) {
  let draft = restore(key)
  const listeners = new Set<() => void>()
  const store = {
    get: () => draft,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    update: (patch: Partial<Outgoing>) => {
      if (!draft.busy) set({ ...draft, ...patch, error: undefined, clientId: freshId() })
    },
    submit: async (send: ThreadProps['send']) => {
      if (draft.busy || (!draft.text.trim() && !draft.attachments?.length && !draft.page && !draft.issue && !draft.card)) return
      const { text, attachments, clientId, replyTo, issue, page, card } = draft
      set({ ...draft, busy: true, error: undefined })
      try {
        await send({ text, attachments, clientId, replyTo, issue, page, card, markdown: true })
        set(blank())
      } catch (error) {
        set({ ...draft, busy: false, error: error instanceof Error ? error.message : '发送失败，请重试' })
      }
    },
  }
  function set(next: Draft) {
    draft = next
    const { text, clientId, replyTo, issue, page, card } = draft
    // A File never enters web storage. A restored text-only draft must not
    // resend with the same client ID as the original attachment.
    const uploads = draft.attachments?.length
    if (uploads || draft.busy) pending.set(key, store)
    else pending.delete(key)
    try {
      if (text || issue || replyTo || page || card)
        sessionStorage.setItem(key, JSON.stringify({ text, issue, replyTo, page, card, clientId: uploads ? undefined : clientId }))
      else sessionStorage.removeItem(key)
    } catch { /* Editing still works when storage is unavailable. */ }
    listeners.forEach((listener) => listener())
  }
  return store
}

export function useThreadDraft(user: number, project: number, room: string) {
  const [store] = useState(() => {
    const key = storageKey('sib.chat.draft.' + user + '.' + project + '.' + room)
    return pending.get(key) ?? createDraft(key)
  })
  const draft = useSyncExternalStore(store.subscribe, store.get)
  return { draft, update: store.update, submit: store.submit }
}
