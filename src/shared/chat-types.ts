export type ContactGroup = { id: string; name: string; members: number[] }
export type ContactBook = { rev: number; groups: ContactGroup[] }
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

export type ChatMessage = {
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
  markdown?: boolean
  reply?: { id: number; sender: number; text: string; recalled?: boolean }
}

export type ChatRoom = {
  id: string
  kind: 'project' | 'direct' | 'group'
  name: string
  dismissed?: 'hide' | 'delete'
  clearedThrough?: number
  /** Only the requesting member's private group name. */
  remark?: string
  owner?: number
  admins?: number[]
  silenced?: number[]
  cards?: Record<number, string>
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
}
