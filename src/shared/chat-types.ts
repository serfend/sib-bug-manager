export type ChatMessage = {
  id: number
  sender: number
  clientId: string
  created: number
  text: string
  recalled?: boolean
  issue?: number
  file?: { name: string; size: number; type: string }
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
