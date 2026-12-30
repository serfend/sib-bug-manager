import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AtSign, ContactRound, Copy, ListChecks, MessageCircle, MessagesSquare, MessageSquareOff, MessageSquareText,
  ShieldMinus, ShieldPlus, UserMinus, type LucideIcon,
} from 'lucide-react'
import { allMentions, groupLimit, memberRights } from '../../../../shared/chat-members.mjs'
import { canChat } from '../../../../shared/permissions.mjs'
import type { ChatRoom, MemberChange } from '../../../../shared/chat-types'
import { useApp, type Member } from '../../core/workspace'
import { Avatar, memberTitle } from '../../ui/people'
import { ChatMenu, useChatMenu, type MenuAnchor } from './chat-menu'
import { copyChatText } from './clipboard'
import { MemberDialog, type MemberEdit } from './member-dialog'
import { FriendActionButton, useFriends } from './friend-actions'
import './member-actions.css'

type Actions = {
  room: ChatRoom
  edit?: (edit: MemberEdit) => void
  direct?: (id: number) => void
  opening?: number
  history: (id: number) => void
  mention: (name?: string) => void
  pending?: string
}
const Context = createContext<Actions | null>(null)
export const MentionNames = createContext<string[]>([])

export function useDirectChat(direct?: (id: number) => Promise<void>) {
  const { toast } = useApp()
  const [opening, setOpening] = useState<number>()
  async function start(id: number) {
    if (!direct || opening) return
    setOpening(id)
    try {
      await direct(id)
    } catch (error) {
      toast(error instanceof Error ? error.message : '发起私聊失败')
    } finally {
      setOpening(undefined)
    }
  }
  return { start, opening }
}

export function MemberActions({ active, room, manage, direct, history, compose, children }: {
  active: boolean
  room: ChatRoom
  manage?: (ids: number[], change: MemberChange) => Promise<void>
  direct?: (id: number) => Promise<void>
  history: Actions['history']
  compose: () => void
  children: ReactNode
}) {
  const { start, opening } = useDirectChat(direct)
  const { members } = useApp()
  const names = useMemo(() => {
    if (room.kind === 'direct') return []
    const ids = new Set(room.members)
    const labels = members.filter((m) => ids.has(m.id)).map((m) => m.name)
    return [...new Set([...allMentions, ...labels, ...Object.values(room.cards ?? {})])].sort((a, b) => b.length - a.length)
  }, [members, room.kind, room.members, room.cards])
  const [pending, setPending] = useState<string>()
  const [editing, setEditing] = useState<MemberEdit>()
  const edit = manage && setEditing
  function mention(name?: string) {
    setPending(name)
    if (name) compose()
  }
  return <Context.Provider value={active ? { room, edit, direct: direct && start, opening, history, mention, pending } : null}>
    <MentionNames.Provider value={names}>{children}</MentionNames.Provider>
    {editing && manage &&
      <MemberDialog {...editing} room={room} save={manage} close={() => setEditing(undefined)} />}
  </Context.Provider>
}

// The composer can mount only after leaving a historical result and returning to the latest messages.
export function useMemberMention(insert: (name: string) => void) {
  const actions = useContext(Context)
  useLayoutEffect(() => {
    if (!actions?.pending) return
    actions.mention()
    insert(actions.pending)
  }, [actions, insert])
}

export function useMemberMenu(member?: Member, select?: () => void) {
  const actions = useContext(Context)
  const { user } = useApp()
  const { trigger, anchor, close } = useChatMenu()
  if (!member || !actions) return
  const direct = member.id !== user.id ? actions.direct : undefined
  return {
    trigger: { ...trigger, 'aria-haspopup': 'menu' as const }, direct, opening: actions.opening,
    popup: anchor && <MemberMenu member={member} anchor={anchor} actions={{ ...actions, direct }} close={close}
      select={member.id === user.id ? undefined : select} />,
  }
}

// Single and multi-select menus must agree on eligibility, including mixed roles and mute states.
export function useMemberOperations(members: Member[], close: () => void, done?: () => void) {
  const actions = useContext(Context)
  const { user, project, toast } = useApp()
  if (!actions?.edit) return { items: [] }
  const { room, edit, mention } = actions
  const candidates = members.map(member => ({
    member, rights: memberRights(room, user, member),
    admin: !!room.admins?.includes(member.id), muted: !!room.silenced?.includes(member.id),
  }))
  const items: ReactNode[] = []
  function add(label: string, Icon: LucideIcon, change: MemberChange, eligible: (m: typeof candidates[number]) => boolean) {
    const targets = candidates.filter(eligible).map(m => m.member)
    if (!targets.length) return
    const batch = done && { selected: members.length, done }
    items.push(<button key={label} role="menuitem" aria-label={label}
      className={'menu-item' + (change.kind === 'remove' ? ' chat-member-remove' : '')}
      onClick={() => {
        close()
        if (targets.length >= groupLimit) return toast('一次最多管理 ' + (groupLimit - 1) + ' 人，请分批操作')
        edit({ targets, change, batch })
      }}>
      <Icon size={16} />{label}{batch && <small>{targets.length} 人</small>}
    </button>)
  }
  add('设置群名片', ContactRound, { kind: 'card', names: room.cards ?? {} }, m => m.rights.card)
  add('设为管理员', ShieldPlus, { kind: 'admin', enabled: true },
    m => m.rights.admin && !m.admin && !m.muted && canChat(m.member, project.id))
  add('取消管理员', ShieldMinus, { kind: 'admin', enabled: false }, m => m.rights.admin && m.admin)
  add('禁言', MessageSquareOff, { kind: 'silence', enabled: true }, m => m.rights.silence && !m.muted)
  add('解除禁言', MessageSquareText, { kind: 'silence', enabled: false }, m => m.rights.silence && m.muted)
  add('移出群聊', UserMinus, { kind: 'remove' }, m => m.rights.remove)
  return { items, mention }
}

function MemberMenu({ member, anchor, actions, close, select }: {
  member: Member; anchor: MenuAnchor; actions: Actions; close: () => void; select?: () => void
}) {
  const { user, toast } = useApp()
  const { viewProfile } = useFriends()
  const { room, edit, direct, opening, mention, history } = actions
  const { items } = useMemberOperations([member], close)
  const card = room.cards?.[member.id]
  const name = card || member.name
  return <ChatMenu anchor={anchor} close={close} role="menu" className="chat-member-menu" width={254}
    name={name + '的成员操作'}>
      <div className="chat-member-identity">
        <Avatar member={member} size={34} title="" />
        <div className="grow">
          <div className="chat-member-heading">
            <strong className="truncate" title={name}>{name}</strong>
            <small className="truncate" title={memberTitle(member)}>{card ? member.name : member.roleName ?? member.role}</small>
          </div>
          {member.login && <small className="chat-member-login">{member.login}</small>}
        </div>
        {user.id === member.id && <small>我</small>}
      </div>
      {user.id !== member.id && <button role="menuitem" className="menu-item"
        onClick={() => { close(); viewProfile(member.id) }}>
        <ContactRound size={16} />查看个人主页
      </button>}
      {direct && <>
        {edit && <button role="menuitem" className="menu-item" onClick={() => { close(); mention(name) }}>
          <AtSign size={16} />提及成员
        </button>}
        <button role="menuitem" className="menu-item" disabled={!!opening} onClick={() => { close(); direct(member.id) }}>
          <MessageCircle size={16} />发起私聊
        </button>
        <FriendActionButton member={member} dismiss={close} />
      </>}
      <button role="menuitem" className="menu-item" onClick={() => { close(); history(member.id) }}>
        <MessagesSquare size={16} />查看群内发言
      </button>
      <button role="menuitem" className="menu-item" onClick={() => {
        close()
        void copyChatText(member.name).then(() => toast('已复制姓名'), () => toast('无法写入剪贴板，请手动复制'))
      }}>
        <Copy size={16} />复制姓名
      </button>
      {select && <button role="menuitem" className="menu-item" onClick={() => { close(); select() }}>
        <ListChecks size={16} />多选
      </button>}
      {!!items.length && <hr />}
      {items}
  </ChatMenu>
}
