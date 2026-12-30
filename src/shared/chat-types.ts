export type PresenceMode = typeof import('./chat-presence.mjs').presenceModes[number]
export type ChatPresence = {
  mode: PresenceMode
  members: Partial<Record<number, Exclude<PresenceMode, 'invisible'>>>
}

export type ContactGroup = { id: string; name: string; members: number[] }
export type ContactBook = { rev: number; groups: ContactGroup[] }
export type ContactProfile = {
  rev: number
  remark: string
  phone: string
  muted: boolean
  blocked: boolean
  hideTheirs: boolean
  hideMine: boolean
  chatOnly: boolean
}
export type ContactProfiles = Partial<Record<number, ContactProfile>>
export type Friendship = { member: number; state: 'incoming' | 'outgoing' | 'accepted'; token: string }
export type FriendAction = 'request' | 'accept' | 'decline' | 'cancel' | 'remove'
export type ContactDirectory = ContactBook & {
  departments: { id: number; name: string; parentId?: number }[]
  assignments: Record<number, number>
}
export type ContactChange =
  | { kind: 'save'; id?: string; name: string; members: number[] }
  | { kind: 'delete'; id: string }

type ChatFile = { name: string; size: number; type: string }
export type ChatAttachment = ChatFile & { position: number; offset: number; width: number; height: number }

export type ChatCardRef = { kind: 'friend' | 'contact'; id: number } | { kind: 'group'; id: string }
export type ChatCard = ChatCardRef & { name: string }
export type ForwardSource = { source: string; ids: number[] }
export type ForwardPreview = { count: number; lines: { sender: number; text: string }[] }
export type ForwardItem = {
  sender: number
  created: number
  text: string
  forward?: ForwardPreview & { items: ForwardItem[] }
  markdown?: boolean
  issue?: number
  page?: string
  card?: ChatCard
  attachments?: ChatAttachment[]
}

export type MessageFilter = 'featured' | 'todo' | 'done'
export type MessageMark = { featured: boolean } | { todo: 'todo' | 'done' | null }
export type MessageState = {
  featured?: boolean
  todo?: 'todo' | 'done'
}
export type Assistance = {
  sharer: number
  state: 'pending' | 'accepted' | 'live' | 'cancelled' | 'declined' | 'expired' | 'ended'
  expires: number
}
export type AssistCommand = 'accept' | 'decline' | 'cancel' | 'offer' | 'answer' | 'connected' | 'end'
export type AssistCandidate = { candidate: string; sdpMLineIndex: number }
export type MessageChange = MessageState & { id: number; deleted?: boolean; recalled?: boolean; assist?: Assistance }

export type ChatMessage = MessageState & {
  forward?: ForwardPreview
  assist?: Assistance
  id: number
  sender: number
  clientId: string
  created: number
  text: string
  recalled?: boolean
  issue?: number
  file?: ChatFile
  images?: ChatAttachment[]
  files?: ChatAttachment[]
  page?: string
  card?: ChatCard
  markdown?: boolean
  reply?: { id: number; sender: number; text: string; recalled?: boolean }
}

export type AnnouncementContent = { title: string; text: string }
export type Announcement = AnnouncementContent & {
  id: string
  author: number
  created: number
  /** Non-managers receive only their own confirmation. */
  confirmed: number[]
}
export type AnnouncementChange =
  | ({ kind: 'publish'; id: string | null } & AnnouncementContent)
  | { kind: 'withdraw' | 'confirm'; id: string }

// Folding retains the previous delivery preference for the "move out" shortcut.
export type GroupDelivery = { mode: 'notify' | 'silent' | 'blocked'; folded: boolean }
export type GroupNotifications = { atMe: boolean; atAll: boolean; announcement: boolean; todo: boolean }
export type GroupPolicyChange = {
  id: string
  delivery?: GroupDelivery
  notifications?: Partial<GroupNotifications>
}
export type GroupAlerts = {
  categorized: number
  enabled: number
  extra: number
  todoVersion: number
  atMe?: boolean
  atAll?: boolean
  todo?: boolean
}

export type ChatRoom = {
  id: string
  kind: 'project' | 'direct' | 'group'
  name: string
  dismissed?: 'hide' | 'delete'
  clearedThrough?: number
  messageVersion?: number
  /** Only the requesting member's private group name. */
  remark?: string
  delivery?: GroupDelivery
  notifications?: GroupNotifications
  alerts?: GroupAlerts
  owner?: number
  admins?: number[]
  silenced?: number[]
  cards?: Record<number, string>
  announcement?: Announcement
  removed?: number[]
  members: number[]
  last?: ChatMessage
  unread: number
  read: Record<number, number>
}

export type InboxChange =
  | { kind: 'restore' }
  | { kind: 'hide'; through: number }
  | { kind: 'delete'; through: number; clearHistory: boolean }

export type MemberChange =
  | { kind: 'admin' | 'silence'; enabled: boolean }
  | { kind: 'card'; names: Record<number, string> }
  | { kind: 'remove' }

export type ChatPage = { messages: ChatMessage[]; more: boolean; newer?: boolean }

export type ChatProfile = {
  remark?: string
  nickname?: string
  delivery?: GroupDelivery
  notifications?: GroupNotifications
}
