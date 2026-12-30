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
  owner?: number
  members: number[]
  last?: ChatMessage
  unread: number
  read: Record<number, number>
}

export type ChatPage = { messages: ChatMessage[]; more: boolean; newer?: boolean }
