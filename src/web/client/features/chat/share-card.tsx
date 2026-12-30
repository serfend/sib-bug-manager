import { createContext, useContext, useState, type ReactNode } from 'react'
import { ChevronRight, ContactRound, LockKeyhole, Search, UserRoundCheck, UsersRound } from 'lucide-react'
import type { ChatCardRef, ChatRoom } from '../../../../shared/chat-types'
import { cardLabels } from '../../../../shared/chat-content.mjs'
import { useApp, type Member } from '../../core/workspace'
import { MenuItem } from '../../ui/controls'
import { Avatar, memberCaption, memberTitle } from '../../ui/people'
import { matchMember } from './contact-tree'
import { useFriends } from './friend-actions'
import { RoomAvatar } from './inbox'
import './share-card.css'

export const cardIcons = { friend: UserRoundCheck, group: UsersRound, contact: ContactRound }

type Directory = {
  people: Map<number, Member>
  groups: Map<string, ChatRoom>
  open: (target: ChatRoom) => Promise<void>
}
const Context = createContext<Directory | null>(null)

export function CardDirectory({ rooms, enabled, open, children }: {
  rooms: ChatRoom[]; enabled: number[]; open: Directory['open']; children: ReactNode
}) {
  const { members } = useApp()
  const active = new Set(enabled)
  const people = new Map(members.filter(m => active.has(m.id)).map(m => [m.id, m]))
  const groups = new Map(rooms.filter(r => r.kind !== 'direct').map(r => [r.id, r]))
  return <Context.Provider value={{ people, groups, open }}>{children}</Context.Provider>
}

export function useShareable(card?: ChatCardRef) {
  const { people, groups } = useContext(Context)!
  const { links, profiles } = useFriends()
  if (!card) return true
  if (card.kind === 'group') return groups.has(card.id)
  return people.has(card.id) && !profiles[card.id]?.blocked &&
    (card.kind !== 'friend' || links.get(card.id)?.state === 'accepted')
}

const labels = { friend: '好友', contact: '联系人', group: '群聊' }

export function CardMenu({ kind, selected, choose, contacts }: {
  kind: ChatCardRef['kind']; selected?: ChatCardRef; choose: (card: ChatCardRef) => void; contacts: () => void
}) {
  const { people, groups } = useContext(Context)!
  const { links, profiles } = useFriends()
  const { user } = useApp()
  const [query, search] = useState('')
  const [limit, show] = useState(50)
  const term = query.trim().toLowerCase()
  const label = labels[kind]
  const results = kind === 'group'
    ? [...groups.values()].filter(r => !r.dismissed && (r.name + ' ' + (r.remark ?? '')).toLowerCase().includes(term))
    : [...people.values()].filter(m => !profiles[m.id]?.blocked &&
        (kind === 'contact' || links.get(m.id)?.state === 'accepted') &&
        matchMember(m, term, profiles[m.id]))
  function select(target: Member | ChatRoom) {
    if ('kind' in target) choose({ kind: 'group', id: target.id })
    else if (kind !== 'group') choose({ kind, id: target.id })
  }
  return <>
    <div className="member-tools">
      <label className="member-search">
        <Search size={15} />
        <input type="search" aria-label={'搜索' + label} placeholder={'搜索' + label} value={query}
          onChange={e => { search(e.target.value); show(50) }} onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && results[0]) {
              e.preventDefault()
              select(results[0])
            }
          }} />
      </label>
    </div>
    <div className="member-options share-options">
      {results.slice(0, limit).map(target => {
        const group = 'kind' in target
        return <MenuItem key={target.id} selected={kind === selected?.kind && target.id === selected.id}
          onClick={() => select(target)}>
          {group ? <RoomAvatar room={target} size={32} /> : <Avatar member={target} size={32} title="" />}
          <span className="grow truncate">{target.name}{target.id === user.id && '（我）'}</span>
          <small className="truncate" title={group ? undefined : target.login}>
            {group ? target.members.length + ' 人' : memberCaption(target)}
          </small>
        </MenuItem>
      })}
      {results.length > limit && <MenuItem onClick={() => show(limit + 50)}>更多{label}</MenuItem>}
      {!results.length && <div className="share-empty">
        {term ? '没有匹配的' + label : '暂无可分享的' + label}
        {kind === 'friend' && <button className="link" onClick={contacts}>从联系人选择</button>}
      </div>}
    </div>
  </>
}

export function ShareCard({ card, preview }: { card: ChatCardRef & { name?: string }; preview?: boolean }) {
  const { user, toast } = useApp()
  const { people, groups, open } = useContext(Context)!
  const { viewProfile } = useFriends()
  const valid = useShareable(preview ? card : undefined)
  const [busy, wait] = useState(false)
  const room = card.kind === 'group' ? groups.get(card.id) : undefined
  const member = card.kind !== 'group' ? people.get(card.id) : undefined
  const self = member?.id === user.id
  const name = member?.name ?? room?.name ?? card.name ?? '名片不可用'
  const Icon = cardIcons[card.kind]
  const label = cardLabels[card.kind]
  const avatar = room ? <RoomAvatar room={room} size={preview ? 30 : 42} /> : member
    ? <Avatar member={member} size={preview ? 30 : 42} title="" />
    : <span className="share-missing"><Icon size={20} /></span>
  if (preview) return <div className="share-preview">
    {avatar}<span className="dim">{label}</span><strong className="truncate" title={member ? memberTitle(member) : name}>{name}</strong>
    {member?.login && <small className="truncate" title={member.login}>{member.login}</small>}
    {!valid && <span role="alert">请重新选择</span>}
  </div>
  const action = room ? '进入群聊' : self ? '我' : member ? '查看资料' : card.kind === 'group' ? '未加入该群' : '成员不可用'
  const detail = room ? (room.kind === 'project' ? '项目群' : '群聊') + ' · ' + room.members.length + ' 人'
    : member ? memberCaption(member) : undefined
  async function visit() {
    if (member && !self) return viewProfile(member.id)
    if (!room || busy) return
    wait(true)
    try { await open(room) } catch (e) { toast((e as Error).message) } finally { wait(false) }
  }
  const available = room || (member && !self)
  return <button type="button" className="share-card" data-kind={card.kind} aria-label={label + '：' + name + '，' + action}
    disabled={!available || busy} onClick={visit}>
    <span className="share-identity">
      {avatar}
      <span className="grow"><strong className="truncate" title={name}>{name}</strong>
        {detail && <small className="truncate" title={detail}>{detail}</small>}</span>
    </span>
    <span className="share-caption"><Icon size={14} />{label}
      <span>{action}</span>{available ? <ChevronRight size={14} /> : !self && <LockKeyhole size={13} />}
    </span>
  </button>
}
