import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bell, BellOff, Ellipsis, Inbox as InboxIcon, MessageCircle, MessagesSquare,
  Pin, PinOff, Plus, Search, UserPlus, UsersRound, X,
} from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { chatPreview } from '../../../../shared/chat-content.mjs'
import { stamp } from '../../core/time'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup, SelectionGroup } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { SearchForm } from '../../ui/search-form'
import type { ChatMessage, ChatRoom, InboxProps, MembersProps } from './chat-model'
import { useDirectChat, useMemberMenu } from './member-actions'
import './inbox.css'

const filters = ['全部', '未读', '群聊'] as const
const modes = ['私聊', '群聊'] as const
const groupLimit = 200

function peer(room: ChatRoom, actor: number) {
  return room.members.find((id) => id !== actor)
}

export function roomName(room: ChatRoom, members: Member[], actor: number) {
  if (room.kind !== 'direct') return room.name || (room.kind === 'project' ? '项目群' : '群聊')
  const other = peer(room, actor)
  return members.find((m) => m.id === other)?.name ?? '前成员'
}

export function RoomAvatar({ room, size }: { room: ChatRoom; size: number }) {
  const { members, user } = useApp()
  if (room.kind === 'direct') {
    const other = peer(room, user.id)
    return <Avatar member={members.find((m) => m.id === other)} size={size} title="" />
  }
  const Icon = room.kind === 'project' ? MessagesSquare : UsersRound
  return <span className="chat-room-icon" data-kind={room.kind} style={{ width: size, height: size }}>
    <Icon size={Math.round(size * 0.54)} aria-hidden="true" />
  </span>
}

function shortTime(time: number) {
  const day = new Date(time)
  const today = new Date()
  if (day.toDateString() === today.toDateString())
    return day.toTimeString().slice(0, 5)
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (day.toDateString() === yesterday.toDateString()) return '昨天'
  return (day.getFullYear() === today.getFullYear() ? '' : day.getFullYear() + '/') +
    (day.getMonth() + 1) + '/' + day.getDate()
}

function preview(message: ChatMessage, sender: string) {
  if (message.recalled) return (sender || '对方') + '撤回了一条消息'
  const file = message.file
  const content = [
    file && (file.type.startsWith('image/') ? '[图片]' : '[文件] ' + file.name),
    message.issue && '[缺陷] ' + issueKey(message.issue),
    chatPreview(message.text, message.images),
  ].filter(Boolean).join(' ')
  return (sender ? sender + '：' : '') + content
}

function SearchField({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="chat-inbox-search">
    <Search size={16} aria-hidden="true" />
    <input ref={input} type="search" value={value} placeholder={label} aria-label={label}
      onChange={(e) => change(e.target.value)} />
    {value && <IconButton name="清空搜索" icon={X} onClick={() => {
      change('')
      input.current?.focus()
    }} />}
  </div>
}

function matchMember(member: Member, term: string) {
  return member.name.toLowerCase().includes(term) || (member.roleName ?? member.role).toLowerCase().includes(term)
}

function PersonInfo({ member }: { member: Member }) {
  return <>
    <Avatar member={member} size={32} title="" />
    <span className="chat-person-name truncate" title={member.name}>{member.name}</span>
    <small className="truncate" title={member.roleName ?? member.role}>{member.roleName ?? member.role}</small>
  </>
}

function Contacts({ people, direct }: { people: Member[]; direct: (id: number) => Promise<void> }) {
  const { start, opening } = useDirectChat(direct)
  return people.map((member) =>
    <button className="chat-person" key={member.id} title={'与' + member.name + '私聊'}
      aria-label={'与' + member.name + '私聊'} disabled={!!opening} aria-busy={member.id === opening}
      onClick={() => start(member.id)}>
      <PersonInfo member={member} />
      <MessageCircle size={16} />
    </button>)
}

function PeopleDialog({ close, submit, existing, enabled }: {
  close: () => void
  enabled: number[]
  submit: InboxProps['create']
  existing?: number[]
}) {
  const { user, members } = useApp()
  const [mode, setMode] = useState<typeof modes[number]>(existing ? '群聊' : '私聊')
  const [name, setName] = useState('')
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = new Set(enabled)
  const candidates = members.filter((m) => m.id !== user.id && active.has(m.id) && !existing?.includes(m.id))
  const term = query.trim().toLowerCase()
  const visible = candidates.filter((m) => matchMember(m, term))
  const selected = candidates.filter((m) => chosen.includes(m.id))
  const limit = groupLimit - (existing?.length ?? 1)
  const valid = existing ? selected.length > 0 : selected.length >= 2 && !!name.trim()
  async function confirm(ids: number[]) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await submit(ids, !existing && mode === '群聊' ? name.trim() : undefined)
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return createPortal(<Modal small title={existing ? '邀请成员' : '发起会话'} close={() => !busy && close()}
    footer={mode === '群聊' && <>
      <small className="grow" role="status">{selected.length < limit ?
        '已选 ' + selected.length + ' 人' : '已达群人数上限'}</small>
      <button className="btn" disabled={busy} onClick={close}>取消</button>
      <button className="btn primary" disabled={!valid || busy || selected.length > limit}
        aria-busy={busy} onClick={() => confirm(selected.map((m) => m.id))}>
        {existing ? '确认邀请' : '创建群聊'}
      </button>
    </>}>
    <div className="chat-people-dialog">
      {existing ? <div className="chat-invite-notice">新成员加入后可以查看此群的历史消息。</div> :
        <SelectionGroup aria-label="会话类型">
          {modes.map((item) => <button key={item} aria-pressed={mode === item} disabled={busy}
            className={mode === item ? 'selected' : ''} onClick={() => {
              setMode(item)
              setError('')
            }}>{item}</button>)}
        </SelectionGroup>}
      {!existing && mode === '群聊' && <label className="field">
        群聊名称
        <input value={name} maxLength={40} placeholder="输入群聊名称" disabled={busy}
          onChange={(e) => setName(e.target.value)} />
      </label>}
      {mode === '群聊' && !existing && <strong>群成员 <small>（至少 2 人）</small></strong>}
      <SearchField label="搜索姓名或角色" value={query} change={setQuery} />
      {mode === '群聊' && selected.length > 0 && <div className="chat-picked" aria-label="已选成员">
        {selected.map((m) => <button key={m.id} disabled={busy} aria-label={'移除' + m.name} title={m.name}
          onClick={() => setChosen(chosen.filter((id) => id !== m.id))}>
          <span className="truncate">{m.name}</span><X size={13} />
        </button>)}
      </div>}
      {error && <div className="chat-invite-error" role="alert">{error}</div>}
      <div className="chat-people-list">
        {mode === '私聊' ? <Contacts people={visible} direct={(id) => confirm([id])} /> :
          visible.map((member) => {
            const checked = chosen.includes(member.id)
            return <label className="chat-person" key={member.id}>
              <input type="checkbox" aria-label={member.name} checked={checked}
                disabled={busy || (!checked && selected.length >= limit)}
                onChange={() => setChosen(checked ? chosen.filter((id) => id !== member.id) : [...chosen, member.id])} />
              <PersonInfo member={member} />
            </label>
          })}
        {!visible.length && <div className="empty" role="status">
          {candidates.length ? '没有匹配的成员' : existing ? '项目成员均已入群' : '暂无其他项目成员'}
        </div>}
      </div>
    </div>
  </Modal>, document.body)
}

function MemberRow({ member }: { member: Member }) {
  const { user } = useApp()
  const menu = useMemberMenu(member)
  const direct = menu?.direct
  const label = member.name + '的成员操作'
  return <div className="chat-member-row">
    <button className="chat-person" {...menu?.trigger}
      aria-label={direct ? '与' + member.name + '私聊' : label}
      aria-busy={menu?.opening === member.id} disabled={!!menu?.opening}
      title={direct ? '与' + member.name + '私聊' : label}
      onClick={direct ? () => direct(member.id) : menu?.trigger.onClick}>
      <PersonInfo member={member} />
      {member.id === user.id && <small>我</small>}
      {direct && <MessageCircle size={16} />}
    </button>
    <button className="icon-btn chat-member-options" title="成员操作" aria-label={member.name + '的更多操作'}
      {...menu?.trigger}><Ellipsis size={17} /></button>
    {menu?.popup}
  </div>
}

export function MembersPanel({ room, close, writable, add, enabled }: MembersProps) {
  const { members } = useApp()
  const [query, setQuery] = useState('')
  const [inviting, setInviting] = useState(false)
  const group = members.filter((m) => room.members.includes(m.id))
  const term = query.trim().toLowerCase()
  const visible = group.filter((m) => matchMember(m, term))
  const full = room.members.length >= groupLimit
  return <section className="chat-members" aria-label="会话成员">
    <div className="chat-inbox-title">
      <h3>会话成员 <small>{group.length}</small></h3>
      {room.kind === 'group' && writable && <IconButton icon={UserPlus} name="邀请成员" disabled={full}
        title={full ? '已达群人数上限' : '邀请成员'} onClick={() => setInviting(true)} />}
      <IconButton icon={X} name="关闭会话成员" onClick={close} />
    </div>
    <SearchField label="搜索姓名或角色" value={query} change={setQuery} />
    <div className="chat-inbox-list">
      {visible.map((member) => <MemberRow key={member.id} member={member} />)}
      {!visible.length && <div className="empty" role="status">没有匹配的成员</div>}
    </div>
    {inviting && writable && <PeopleDialog close={() => setInviting(false)} existing={room.members} submit={add} enabled={enabled} />}
  </section>
}

export function Inbox({ rooms, selected, select, create, pinned, muted, togglePin, toggleMute, writable, refresh }: InboxProps) {
  const { user, members } = useApp()
  const [creating, setCreating] = useState(false)
  const [filter, setFilter] = useState<typeof filters[number]>('全部')
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const contacts = new Set(rooms.filter((r) => r.kind === 'direct').map((r) => peer(r, user.id)))
  const enabled = rooms.find((r) => r.kind === 'project')?.members ?? []
  const active = new Set(enabled)
  const suggestions = filter === '全部' && writable ?
    members.filter((m) => m.id !== user.id && active.has(m.id) && !contacts.has(m.id) && matchMember(m, term)) : []
  const unread = rooms.filter((r) => r.unread > 0).length
  const rows = rooms.filter((r) => filter === '未读' ? r.unread > 0 : filter === '全部' || r.kind !== 'direct')
    .map((room) => {
      const name = roomName(room, members, user.id)
      const author = room.last?.sender
      const sender = author === user.id ? '我' : room.kind === 'direct' ? '' :
        members.find((m) => m.id === author)?.name ?? '前成员'
      const summary = room.last ? preview(room.last, sender).slice(0, 240) : room.kind === 'direct' ? '暂无消息' :
        (room.kind === 'project' ? '全体项目成员 · ' : '') + room.members.length + ' 人'
      return { room, name, summary, pin: pinned.includes(room.id), mute: muted.includes(room.id) }
    })
    .filter(({ name, summary }) => !term || name.toLowerCase().includes(term) || summary.toLowerCase().includes(term))
    .sort((a, b) => Number(b.pin) - Number(a.pin) || (b.room.last?.created ?? 0) - (a.room.last?.created ?? 0))
  async function start(ids: number[], name?: string) {
    await create(ids, name)
    setQuery('')
    setFilter('全部')
  }
  return <section className="chat-inbox" aria-label="会话列表">
    <div className="chat-inbox-title">
      <h2>会话</h2>
      <IconButton name="发起会话" icon={Plus} disabled={!writable} onClick={() => setCreating(true)} />
    </div>
    <SearchForm className="chat-filters compact" label="会话列表筛选" onRefresh={refresh}
      onReset={() => { setQuery(''); setFilter('全部') }}>
      <SearchField label="搜索会话或成员" value={query} change={setQuery} />
    </SearchForm>
    <SelectionGroup aria-label="会话筛选">
      {filters.map((item) => <button key={item} className={item === filter ? 'selected' : ''}
        aria-pressed={item === filter} onClick={() => setFilter(item)}>
        {item}{item === '未读' && unread > 0 && <span>{unread > 99 ? '99+' : unread}</span>}
      </button>)}
    </SelectionGroup>
    <div className="chat-inbox-list">
      {rows.map(({ room, name, summary, pin, mute }) => <div className="chat-room-row" key={room.id}>
        <button className="chat-room-open" aria-label={name} aria-current={room.id === selected}
          aria-description={[pin && '已置顶', mute && '已免打扰', room.unread > 0 && room.unread + ' 条未读',
            summary].filter(Boolean).join('，')}
          onClick={() => select(room.id)}>
          <RoomAvatar room={room} size={40} />
          <span className="grow">
            <span className="chat-room-line">
              <strong className="truncate" title={name}>{name}</strong>
              {pin && <Pin aria-label="已置顶" size={13} />}
              <small title={room.last && stamp(room.last.created)}>{room.last && shortTime(room.last.created)}</small>
            </span>
            <span className="chat-room-line">
              <span className="grow truncate">{summary}</span>
              {mute && <BellOff aria-label="已免打扰" size={14} />}
              {room.unread > 0 && <span className="chat-room-unread" data-muted={mute}
                aria-label={room.unread + ' 条未读'}>{room.unread > 99 ? '99+' : room.unread}</span>}
            </span>
          </span>
        </button>
        <Popup name={name + '的会话设置'} tip="会话设置" className="icon-btn chat-room-options"
          trigger={<Ellipsis size={16} />} align="right" wide={148}>
          {(close) => <>
            <MenuItem onClick={() => { togglePin(room.id); close() }}>
              {pin ? <PinOff size={16} /> : <Pin size={16} />}{pin ? '取消置顶' : '置顶会话'}
            </MenuItem>
            <MenuItem onClick={() => { toggleMute(room.id); close() }}>
              {mute ? <Bell size={16} /> : <BellOff size={16} />}{mute ? '取消免打扰' : '消息免打扰'}
            </MenuItem>
          </>}
        </Popup>
      </div>)}
      {suggestions.length > 0 && <>
        <div className="chat-contact-title">
          项目成员
          {!term && suggestions.length > 5 && <button className="link" onClick={() => setCreating(true)}>查看全部</button>}
        </div>
        <Contacts people={term ? suggestions : suggestions.slice(0, 5)} direct={(id) => start([id])} />
      </>}
      {!rows.length && !suggestions.length && <div className="empty" role="status">
        {term ? <Search /> : <InboxIcon />}
        {term ? '没有匹配的结果' : filter === '未读' ? '暂无未读消息' : '暂无会话'}
      </div>}
    </div>
    {creating && writable && <PeopleDialog close={() => setCreating(false)} submit={start} enabled={enabled} />}
  </section>
}
