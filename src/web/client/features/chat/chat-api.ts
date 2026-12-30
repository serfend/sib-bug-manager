import { apiFetch } from '../../core/api'
import type { ForwardItem, ForwardSource } from '../../../../shared/chat-types'
import type { Assistance, AssistCandidate, AssistCommand } from '../../../../shared/chat-types'
import type { ChatPresence, PresenceMode } from '../../../../shared/chat-types'
import type { AnnouncementChange } from '../../../../shared/chat-types'
import type { MessageChange, MessageFilter, MessageMark } from '../../../../shared/chat-types'
import type { ContactBook, ContactChange, ContactDirectory, ContactProfile, ContactProfiles } from '../../../../shared/chat-types'
import type { ChatProfile, FriendAction, Friendship, GroupPolicyChange, InboxChange, MemberChange } from '../../../../shared/chat-types'
import type { ChatMessage, ChatPage, ChatRoom, Outgoing } from './chat-model'

export function chatApi(project: number, actor: number) {
  const root = 'chat/' + project
  const room = (id: string) => '/' + encodeURIComponent(id)
  async function request(path: string, body?: object, signal?: AbortSignal) {
    const headers = new Headers({ 'X-Sib-Actor': String(actor) })
    const timeout = AbortSignal.timeout(body instanceof FormData ? 90000 : 15000)
    if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json')
    const response = await apiFetch(root + path, {
      headers, method: body ? 'POST' : 'GET',
      keepalive: !!body && ((path === '/presence' && 'leave' in body) || ('command' in body && body.command === 'end')),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      body: body instanceof FormData ? body : JSON.stringify(body),
    }).catch(() => { throw Error('网络连接中断，请重试') })
    if (!response.ok) {
      const error = await response.json().catch(() => null)
      throw Object.assign(Error(error?.message || '暂时无法访问会话，请重试'), { status: response.status })
    }
    return response
  }
  async function json<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
    return (await request(path, body, signal)).json()
  }
  return {
    project, actor,
    contacts: (signal: AbortSignal) => json<ContactDirectory>('/contacts', undefined, signal),
    changeContacts: (rev: number, change: ContactChange) => json<ContactBook>('/contacts', { rev, ...change }),
    list: (signal: AbortSignal) =>
      json<{ rooms: ChatRoom[]; enabled: number[]; friends: Friendship[]; profiles: ContactProfiles; presence: ChatPresence }>('', undefined, signal),
    presence: (client: string, update: { idle: number; mode?: PresenceMode } | { leave: true }, signal?: AbortSignal) =>
      json<{ changed: boolean }>('/presence', { client, ...update }, signal),
    contactProfile: (member: number, profile: ContactProfile) =>
      json<ContactProfile>('/contacts/' + member + '/profile', profile),
    friend: (member: number, kind: FriendAction, token?: string) => json<Friendship[]>('/friends', { member, kind, token }),
    create: (members: number[], name?: string) => json<ChatRoom>('', { members, name }),
    inviteAssist: (key: string, share: boolean, clientId: string) =>
      json<ChatMessage>(room(key) + '/assist', { share, clientId }),
    assist: (key: string, id: number, command: AssistCommand, sdp?: string) =>
      json<MessageChange>(room(key) + '/assist/' + id, { command, sdp }),
    assistIce: (key: string, id: number, candidates: AssistCandidate[], signal: AbortSignal) =>
      json<MessageChange>(room(key) + '/assist/' + id, { command: 'ice', candidates }, signal),
    assistStatus: (key: string, id: number, signal: AbortSignal) =>
      json<Assistance & { sdp?: string; iceServers?: RTCIceServer[]; candidates?: AssistCandidate[]; trickle?: boolean }>(
        room(key) + '/assist/' + id, undefined, signal),
    inbox: (id: string, change: InboxChange) => json<ChatRoom>(room(id) + '/inbox', change),
    add: (id: string, members: number[]) => json<ChatRoom>(room(id) + '/members', { members }),
    profile: (id: string, changes: ChatProfile) => json<ChatRoom>(room(id) + '/profile', changes),
    groupPolicies: (changes: GroupPolicyChange[]) => json<ChatRoom[]>('/group-policies', { changes }),
    announcement: (id: string, change: AnnouncementChange) => json<ChatRoom>(room(id) + '/announcement', change),
    manage: (id: string, members: number[], change: MemberChange) => members.length === 1
      ? json<ChatRoom>(room(id) + '/members/' + members[0],
          change.kind === 'card' ? { kind: 'card', name: change.names[members[0]] } : change)
      : json<ChatRoom>(room(id) + '/members/manage', { ...change, members }),
    history(id: string, params: {
      before?: number; around?: number; q?: string; sender?: number; filter?: MessageFilter
    }, signal: AbortSignal) {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) query.set(key, String(value))
      }
      return json<ChatPage>(room(id) + '/messages?' + query, undefined, signal)
    },
    send(id: string, { attachments, card, ...message }: Outgoing) {
      const data = new FormData()
      if (card) data.set('card', JSON.stringify(card))
      for (const [key, value] of Object.entries(message)) {
        if (value !== undefined) data.set(key, String(value))
      }
      for (const item of attachments ?? []) {
        data.append('attachment', item.file)
        data.append('offset', String(item.offset))
      }
      return json<ChatMessage>(room(id) + '/messages', data)
    },
    read: (key: string, id: number, todoVersion?: number) => json(room(key) + '/read', { id, todoVersion }),
    batch: (key: string, operation: 'delete' | 'recall', ids: number[]) =>
      json<MessageChange[]>(room(key) + '/batch', { operation, ids }),
    forward: (key: string, source: ForwardSource, clientId: string, text: string) =>
      json<ChatMessage>(room(key) + '/forward', { ...source, clientId, text }),
    forwarded: (key: string, id: number, signal: AbortSignal) =>
      json<ForwardItem[]>(room(key) + '/forward/' + id, undefined, signal),
    changes: (key: string, since: number, signal: AbortSignal) =>
      json<MessageChange[]>(room(key) + '/changes?since=' + since, undefined, signal),
    mark: (key: string, id: number, change: MessageMark) => json<MessageChange>(room(key) + '/mark', { id, ...change }),
    delete: (key: string, id: number) => json<MessageChange>(room(key) + '/delete', { id }),
    recall: (key: string, id: number) => json<ChatMessage>(room(key) + '/recall', { id }),
    file: async (key: string, id: number, position?: number) =>
      (await request(room(key) + '/files/' + id + (position ? '/' + position : ''))).blob(),
  }
}

export type ChatApi = ReturnType<typeof chatApi>
