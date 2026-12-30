import type { ChatRoom, ChatMessage } from '../../../../shared/chat-types'

export type { ChatRoom, ChatMessage, ChatPage } from '../../../../shared/chat-types'

export type Outgoing = {
  text: string
  images?: { offset: number; file: File }[]
  clientId: string
  replyTo?: number
  file?: File
  issue?: number
}

export type ThreadProps = {
  room: ChatRoom
  messages: ChatMessage[]
  loading: boolean
  error: string
  more: boolean
  older: () => void
  retry: () => void
  send: (value: Outgoing) => Promise<void>
  recall: (id: number) => Promise<void>
  file: (id: number, position?: number) => Promise<Blob>
  writable: boolean
  read: (id: number) => void
  initialUnread: number
  focusId?: number
  locate: (id: number) => void
  latest: () => void
}

export type InboxProps = {
  refresh: () => void
  rooms: ChatRoom[]
  selected: string
  select: (id: string) => void
  create: (members: number[], name?: string) => Promise<void>
  muted: string[]
  pinned: string[]
  togglePin: (id: string) => void
  toggleMute: (id: string) => void
  writable: boolean
}

export type MembersProps = {
  room: ChatRoom
  enabled: number[]
  close: () => void
  direct: (id: number) => Promise<void>
  writable: boolean
  add: (members: number[]) => Promise<void>
}
