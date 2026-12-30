import type { Announcement, ChatCardRef, ChatRoom, ChatMessage, GroupDelivery, InboxChange, MessageMark } from '../../../../shared/chat-types'
import { pendingAnnouncement } from '../../../../shared/chat-members.mjs'
import type { InboxView } from './chat-view'
import type { ForwardItem } from '../../../../shared/chat-types'

export type { ChatRoom, ChatMessage, ChatPage } from '../../../../shared/chat-types'

// Silent messages keep their row count. Only enabled alerts light up the navigation.
export function roomActivity(room: ChatRoom, actor: number, delivery: GroupDelivery) {
  const { mode, folded } = delivery
  const blocked = mode === 'blocked'
  const mute = mode === 'silent'
  const announcement = !blocked && room.notifications?.announcement !== false
  const pending = announcement && pendingAnnouncement(room, actor)
  const alerts = room.alerts
  const ordinary = room.unread - (alerts?.categorized ?? 0)
  const hidden = blocked || room.dismissed
  const count = hidden ? 0 : room.unread + (alerts?.extra ?? 0) + Number(pending)
  const attention = hidden ? 0 : (mute ? 0 : ordinary) + (alerts?.enabled ?? 0) + Number(pending)
  return { delivery, folded, mute, blocked, announcement, pending, count, attention }
}

export function announcementSummary(notice: Announcement) {
  return notice.title || notice.text.replace(/^#{1,6}\s+/, '').replace(/\s+/g, ' ').slice(0, 160)
}

export type Outgoing = {
  text: string
  attachments?: { offset: number; file: File }[]
  page?: string
  card?: ChatCardRef
  markdown?: boolean
  clientId: string
  replyTo?: number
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
  remove: (id: number) => Promise<void>
  batch: (operation: 'delete' | 'recall', ids: number[]) => Promise<void>
  forwarded: (id: number, signal: AbortSignal) => Promise<ForwardItem[]>
  mark?: (id: number, change: MessageMark) => Promise<void>
  file: (id: number, position?: number) => Promise<Blob>
  writable: boolean
  read: (id: number) => void
  initialUnread: number
  focusId?: number
  locate: (id: number) => void
  latest: () => void
}

export type InboxProps = InboxView & {
  browse: (change: Partial<InboxView>) => void
  requests: number
  enabled: number[]
  refresh: () => void
  rooms: ChatRoom[]
  selected: string
  select: (id: string) => void
  settings: (id: string, notificationsOnly?: boolean) => void
  manageGroups: () => void
  announcement: (id: string) => void
  create: (members: number[], name?: string) => Promise<void>
  activity: (room: ChatRoom) => ReturnType<typeof roomActivity>
  pinned: string[]
  togglePin: (id: string) => void
  toggleMute: (member: number) => Promise<void>
  changeInbox: (id: string, change: InboxChange) => Promise<void>
  toggleFold: (room: ChatRoom) => Promise<void>
  writable: boolean
}

export type MembersProps = {
  query: string
  setQuery: (query: string) => void
  room: ChatRoom
  enabled: number[]
  close: () => void
  writable: boolean
  add: (members: number[]) => Promise<void>
}
