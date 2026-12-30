import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft, Bell, BellOff, Check, ChevronRight, Ellipsis, FolderClosed, FolderMinus, FolderPlus,
  ContactRound, EyeOff, Inbox as InboxIcon, Megaphone, MessagesSquare, MessageSquareOff,
  Pin, PinOff, Plus, Search, Settings, Settings2, Trash2, UserPlus, UsersRound, X,
} from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import type { ContactProfiles } from '../../../../shared/chat-types'
import { chatFiles, chatPreview } from '../../../../shared/chat-content.mjs'
import { stamp } from '../../core/time'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, MenuItem, Modal } from '../../ui/controls'
import { memberTitle } from '../../ui/people'
import { PresenceAvatar, PresenceLabel, PresencePicker } from './presence'
import { announcementSummary, type ChatMessage, type ChatRoom, type InboxProps, type MembersProps } from './chat-model'
import { groupManager } from '../../../../shared/chat-members.mjs'
import { ChatMenu, useChatMenu } from './chat-menu'
import { foldedView, views } from './chat-view'
import { useMemberMenu } from './member-actions'
import { useMemberSelection } from './member-selection'
import { useFriends } from './friend-actions'
import { matchMember } from './contact-tree'
import { Directory } from './directory'
import { Friends } from './friends'
import { groupLimit, PeopleDialog, SearchField, type Picker } from './people'
import { SenderRole } from './sender-role'
import './inbox.css'

function peer(room: ChatRoom, actor: number) {
  return room.members.find((id) => id !== actor)
}

export function roomName(room: ChatRoom, members: Member[], actor: number) {
  if (room.kind !== 'direct') return room.remark || room.name || (room.kind === 'project' ? '项目群' : '群聊')
  const other = peer(room, actor)
  return members.find((m) => m.id === other)?.name ?? '前成员'
}

export function roomLabel(room: ChatRoom, members: Member[], actor: number, profiles: ContactProfiles) {
  const other = room.kind === 'direct' ? peer(room, actor) : undefined
  const profile = other ? profiles[other] : undefined
  const contact = other ? members.find(m => m.id === other) : undefined
  const label = other ? contact?.name ?? '前成员' : roomName(room, members, actor)
  return { name: profile?.remark || label, original: other ? label : room.name, login: contact?.login, phone: profile?.phone }
}

export function RoomAvatar({ room, size }: { room: ChatRoom; size: number }) {
  const { members, user } = useApp()
  if (room.kind === 'direct') {
    const other = peer(room, user.id)
    return <PresenceAvatar member={members.find((m) => m.id === other)} size={size} />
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
    chatPreview(message.text, chatFiles(message), message.page, message.card, message.forward),
  ].filter(Boolean).join(' ')
  return (sender ? sender + '：' : '') + content
}

function MemberRow({ room, member, selection }: {
  room: ChatRoom; member: Member; selection: ReturnType<typeof useMemberSelection>
}) {
  const { user } = useApp()
  const { viewProfile } = useFriends()
  const select = () => selection.start(member.id)
  const menu = useMemberMenu(member, select)
  const direct = menu?.direct
  const name = room.cards?.[member.id] || member.name
  const label = name + '的成员操作'
  const multi = selection.active
  return <div className="chat-member-row">
    {!multi && member.id !== user.id && <button className="contact-avatar" {...menu?.trigger}
      aria-label={'查看' + name + '的主页'} title="查看个人主页"
      onClick={e => e.ctrlKey || e.metaKey ? select() : viewProfile(member.id)}>
      <PresenceAvatar member={member} size={34} />
    </button>}
    <button className="chat-person" {...multi ? selection.checkbox(member.id) : {
      ...menu?.trigger,
      'aria-busy': menu?.opening === member.id, disabled: !!menu?.opening,
      title: direct ? '与' + member.name + '私聊' : label,
      onClick: e => {
        if ((e.ctrlKey || e.metaKey) && member.id !== user.id) select()
        else if (direct) direct(member.id)
        else menu?.trigger.onClick(e)
      },
    }} aria-label={multi ? name : direct ? '与' + name + '私聊' : label}>
      {(multi || member.id === user.id) && <PresenceAvatar member={member} size={34} />}
      <span className="grow chat-member-caption">
        <span><strong className="truncate" title={name}>{name}</strong>
          {member.id === user.id && <small>我</small>}
          <SenderRole room={room} member={member} />
          <small><PresenceLabel id={member.id} compact /></small>
        </span>
        <small className="truncate" title={memberTitle(member) + ' · ' + (member.roleName ?? member.role)}>
          {name !== member.name && member.name + ' · '}{member.login || member.roleName || member.role}
        </small>
      </span>
      {room.silenced?.includes(member.id) && <small className="chat-silenced">已禁言</small>}
      {multi && member.id !== user.id && <span className="chat-batch-check"><Check size={14} strokeWidth={3} /></span>}
    </button>
    {!multi && <button className="icon-btn chat-member-options" title="成员操作" aria-label={name + '的更多操作'}
      {...menu?.trigger}><Ellipsis size={17} /></button>}
    {!multi && menu?.popup}
  </div>
}

export function MembersPanel({ room, close, writable, add, enabled, query, setQuery }: MembersProps) {
  const { profiles } = useFriends()
  const { members, user } = useApp()
  const [inviting, setInviting] = useState(false)
  const rank = (member: Member) => member.id === room.owner ? 0 : groupManager(room, member) ? 1 : 2
  const group = members.filter((m) => room.members.includes(m.id)).sort((a, b) => rank(a) - rank(b))
  const term = query.trim().toLowerCase()
  const visible = group.filter((m) => matchMember(m, term, profiles[m.id]) || room.cards?.[m.id]?.toLowerCase().includes(term))
  const selection = useMemberSelection(room, group, visible, !!term)
  const full = room.kind === 'group' && room.members.length >= groupLimit
  const manager = groupManager(room, user)
  const invite = writable && (room.kind === 'group' || (manager && !!room.removed?.length))
  return <section className="chat-members" aria-label="会话成员" ref={selection.panel}>
    <div className="chat-inbox-title">
      <h3>会话成员 <small>{group.length}</small></h3>
      {selection.toggle}
      {invite && !selection.active && <IconButton icon={UserPlus} name="邀请成员" disabled={full}
        title={full ? '已达群人数上限' : '邀请成员'} onClick={() => setInviting(true)} />}
      <IconButton icon={X} name="关闭会话成员" onClick={close} />
    </div>
    <SearchField label="搜索群名片、姓名或角色" placeholder="姓名、账号或群名片" value={query} change={setQuery} />
    {selection.summary}
    <div className="chat-inbox-list">
      {visible.map((member) => <MemberRow key={member.id} room={room} member={member} selection={selection} />)}
      {!visible.length && <div className="empty" role="status">没有匹配的成员</div>}
    </div>
    {selection.toolbar}
    {inviting && invite && <PeopleDialog close={() => setInviting(false)} existing={room.members} submit={add}
      projectGroup={room.kind === 'project'} enabled={manager ? enabled : enabled.filter((id) => !room.removed?.includes(id))} />}
  </section>
}

type Row = ReturnType<InboxProps['activity']> & {
  original: string; phone?: string; login?: string
  room: ChatRoom; name: string; summary: string; pin: boolean; updated: number
}

function Unread({ count, muted }: { count: number; muted: boolean }) {
  return count > 0 ? <span className="chat-room-unread" data-muted={muted}
    aria-label={count + ' 条未读'}>{count > 99 ? '99+' : count}</span> : null
}

function DeleteRoom({ name, close, confirm }: {
  name: string; close: () => void; confirm: (clear: boolean) => Promise<void>
}) {
  const { toast } = useApp()
  const [clear, setClear] = useState(false)
  const [busy, wait] = useState(false)
  async function remove() {
    wait(true)
    try {
      await confirm(clear)
    } catch (error) {
      toast((error as Error).message)
    } finally {
      close()
    }
  }
  return createPortal(<Modal small title="删除会话" close={() => !busy && close()} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary chat-confirm-remove" disabled={busy} onClick={remove}>
      <Trash2 size={15} />{busy ? '正在删除…' : '确认删除'}
    </button>
  </>}>
    <div className="chat-delete-room">
      <p>从最近沟通中删除“<strong>{name}</strong>”？</p>
      <label><input type="checkbox" checked={clear} disabled={busy}
        onChange={event => setClear(event.target.checked)} />同时删除聊天记录</label>
      <small aria-live="polite">{clear ? '仅清除我的聊天记录，不影响其他成员。此操作无法撤销。' :
        '聊天记录将保留，收到新消息时会话会重新出现。'}</small>
    </div>
  </Modal>, document.body)
}

function RoomRow({ row, inbox }: { row: Row; inbox: InboxProps }) {
  const { room, name, summary, pin, mute, folded, updated, count, pending } = row
  const { selected, select, settings, togglePin, toggleMute, toggleFold, changeInbox } = inbox
  const { toast, user } = useApp()
  const { viewProfile, profiles } = useFriends()
  const other = room.kind === 'direct' ? peer(room, user.id) : undefined
  const { anchor, trigger, close } = useChatMenu()
  const [deleting, remove] = useState<number>()
  const through = room.last?.id ?? room.clearedThrough ?? 0
  const group = room.kind !== 'direct'
  const flags = [pending && '群公告', room.alerts?.atMe && '@我的', room.alerts?.atAll && '@全体',
    room.alerts?.todo && '群待办'].filter(Boolean)
  const label = name + '的会话设置'
  function hide() {
    close()
    void changeInbox(room.id, { kind: 'hide', through }).catch(error => toast(error.message))
  }
  return <div className="chat-room-row">
    <button className="chat-room-open" aria-label={name} aria-current={room.id === selected}
      aria-description={[pin && '已置顶', mute && '已免打扰', folded && '已折叠', row.blocked && '已屏蔽消息', count > 0 && count + ' 条未读', pending && '群公告待确认',
        summary].filter(Boolean).join('，')}
      onContextMenu={trigger.onContextMenu}
      onKeyDown={trigger.onKeyDown}
      onClick={() => { close(); select(room.id) }}>
      {!other && <RoomAvatar room={room} size={40} />}
      <span className="grow">
        <span className="chat-room-line">
          <strong className="truncate" title={name === row.original ? name : name + '（' + row.original + '）'}>{name}</strong>
          {row.login && <span className="chat-room-login truncate" title={row.login}>{row.login}</span>}
          {(row.blocked || (other && profiles[other]?.blocked)) && <MessageSquareOff aria-label="已屏蔽消息" size={14} />}
          {pin && <Pin aria-label="已置顶" size={13} />}
          <small title={updated ? stamp(updated) : undefined}>{updated ? shortTime(updated) : ''}</small>
        </span>
        <span className="chat-room-line">
          <span className="grow truncate">{flags.map(flag => <span key={String(flag)} className="announcement-flag">[{flag}] </span>)}{summary}</span>
          {mute && <BellOff aria-label="已免打扰" size={14} />}
          <Unread count={count} muted={!row.attention} />
        </span>
      </span>
    </button>
    {other && <button className="contact-avatar" aria-label={'查看' + name + '的主页'} title="查看个人主页"
      onContextMenu={trigger.onContextMenu} onClick={() => viewProfile(other)}>
      <RoomAvatar room={room} size={40} />
    </button>}
    <button className="icon-btn chat-room-options" aria-label={label} title="会话设置" aria-haspopup="dialog" {...trigger}>
      <Ellipsis size={16} />
    </button>
    {anchor && <ChatMenu anchor={anchor} close={close} name={label} role="dialog" className="chat-room-menu"
      align="right" width={172}>
      <MenuItem onClick={() => { togglePin(room.id); close() }}>
        {pin ? <PinOff size={16} /> : <Pin size={16} />}{pin ? '取消置顶' : '置顶会话'}
      </MenuItem>
      {other && <MenuItem onClick={() => { close(); viewProfile(other) }}>
        <ContactRound size={16} />查看个人主页
      </MenuItem>}
      {other && <MenuItem onClick={() => { void toggleMute(other).catch(error => toast(error.message)); close() }}>
        {mute ? <Bell size={16} /> : <BellOff size={16} />}{mute ? '取消免打扰' : '消息免打扰'}
      </MenuItem>}
      {group && <>
        <MenuItem onClick={() => { close(); settings(room.id, true) }}>
          <BellOff size={16} />消息免打扰<ChevronRight size={14} />
        </MenuItem>
        {!row.blocked && <MenuItem onClick={() => { close(); void toggleFold(room).catch(error => toast(error.message)) }}>
          {folded ? <FolderMinus size={16} /> : <FolderPlus size={16} />}{folded ? '移出折叠列表' : '添加到折叠列表'}
        </MenuItem>}
        <MenuItem onClick={() => { close(); inbox.announcement(room.id) }}>
          <Megaphone size={16} />群公告
        </MenuItem>
        <MenuItem onClick={() => { close(); settings(room.id) }}>
          <Settings2 size={16} />群聊设置
        </MenuItem>
      </>}
      <hr />
      <MenuItem onClick={hide}><EyeOff size={16} />隐藏会话</MenuItem>
      <MenuItem onClick={() => { close(); remove(through) }}><Trash2 size={16} />删除会话</MenuItem>
    </ChatMenu>}
    {deleting !== undefined && <DeleteRoom name={name} close={() => remove(undefined)}
      confirm={clearHistory => changeInbox(room.id, { kind: 'delete', through: deleting, clearHistory })} />}
  </div>
}

function FolderEntry({ rows, inbox }: { rows: Row[]; inbox: InboxProps }) {
  const unread = rows.reduce((total, { count }) => total + count, 0)
  const muted = !rows.some(row => row.attention)
  const current = rows.some(({ room }) => room.id === inbox.selected)
  return <div className="chat-folded">
    <button className="chat-folded-entry" aria-label={foldedView}
      data-current={current} onClick={() => inbox.browse({ view: foldedView })}
      aria-description={rows.length + ' 个群聊，' + unread + ' 条未读'}>
      <span className="chat-folder-icon"><FolderClosed size={21} /></span>
      <strong>{foldedView}</strong>
      <small className="grow">{rows.length} 个群</small>
      <Unread count={unread} muted={muted} />
      <ChevronRight size={16} />
    </button>
  </div>
}

function FindRoom({ rows, open, close }: {
  rows: Row[]; open: (room: ChatRoom) => Promise<void>; close: () => void
}) {
  const [query, search] = useState('')
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const term = query.trim().toLowerCase()
  const matches = rows.filter(({ room, name, original, login, phone, summary }) => term
    ? name.toLowerCase().includes(term) || original.toLowerCase().includes(term) || login?.toLowerCase().includes(term) || phone?.includes(term) ||
      (!room.dismissed && summary.toLowerCase().includes(term))
    : room.dismissed !== 'delete')
  async function choose(room: ChatRoom) {
    wait(true)
    try {
      await open(room)
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  return createPortal(<Modal small title="查找会话" close={() => !busy && close()}>
    <div className="chat-people-dialog">
      <SearchField label="搜索会话名称或群聊备注" placeholder="搜索会话、账号或备注" value={query} change={search} />
      <div className="chat-people-list">
        {matches.map(({ room, name, login, folded }) =>
          <button key={room.id} className="chat-person" aria-label={name} disabled={busy} onClick={() => choose(room)}>
            <RoomAvatar room={room} size={32} />
            <span className="truncate">{name}</span>
            {login && <small className="truncate" title={login}>{login}</small>}
            {room.dismissed === 'hide' ? <small>已隐藏</small> : folded && <small>已折叠</small>}
          </button>)}
        {!matches.length && <div className="empty" role="status">没有匹配的会话</div>}
      </div>
      {error && <div className="chat-invite-error" role="alert">{error}</div>}
    </div>
  </Modal>, document.body)
}

export function Inbox(props: InboxProps & { recentOnly?: boolean }) {
  const { profiles } = useFriends()
  const { requests, rooms, enabled, create, pinned, writable, refresh } = props
  const { user, members } = useApp()
  const [creating, setCreating] = useState<Picker>()
  const { view, browse } = props
  const [finding, find] = useState(false)
  const rows = rooms.map((room) => {
      const author = room.last?.sender
      const sender = author === user.id ? '我' : room.kind === 'direct' ? '' :
        (author && (room.cards?.[author] || profiles[author]?.remark)) || members.find((m) => m.id === author)?.name || '前成员'
      const activity = props.activity(room)
      const notice = activity.announcement && room.announcement
      const updated = Math.max(room.last?.created ?? 0, notice ? notice.created : 0)
      const summary = notice && (activity.pending || !room.last) ? announcementSummary(notice) :
        room.last ? preview(room.last, sender).slice(0, 240) : room.kind === 'direct' ? '暂无消息' :
        (room.kind === 'project' ? '项目成员 · ' : '') + room.members.length + ' 人'
      return { room, ...roomLabel(room, members, user.id, profiles), summary, updated, ...activity, pin: pinned.includes(room.id) }
    })
    .sort((a, b) => Number(b.pin) - Number(a.pin) || b.updated - a.updated)
  const unread = rows.some(row => row.attention)
  const recent = rows.filter(row => !row.room.dismissed)
  const folder = recent.filter(row => row.folded)
  const preferences = <IconButton name="即时沟通设置" title="即时沟通设置 · 群消息管理" icon={Settings}
    aria-haspopup="dialog" onClick={props.manageGroups} />
  const renderRow = (row: Row) => <RoomRow key={row.room.id} row={row} inbox={props} />
  useLayoutEffect(() => {
    if (view === foldedView && !folder.length) browse({ view: '最近沟通' })
  }, [view, folder.length, browse])
  if (view === foldedView) return <section className="chat-inbox" aria-label={foldedView}>
    <div className="chat-inbox-title chat-folded-heading">
      <IconButton icon={ArrowLeft} name="返回最近沟通" onClick={() => browse({ view: '最近沟通' })} />
      <h2>{foldedView}</h2>
      <small>{folder.length} 个群</small>
      {!props.recentOnly && preferences}
    </div>
    <div className="chat-inbox-list">{folder.map(renderRow)}</div>
  </section>

  function recentList() {
    const main = recent.filter(row => !row.folded)
    return <div className="chat-inbox-list">
      {main.filter(row => row.pin).map(renderRow)}
      {folder.length > 0 && <FolderEntry rows={folder} inbox={props} />}
      {main.filter(row => !row.pin).map(renderRow)}
      {!recent.length && <div className="empty" role="status"><InboxIcon />暂无最近沟通</div>}
    </div>
  }
  if (props.recentOnly) return <section className="chat-inbox" aria-label="最近会话列表">{recentList()}</section>

  async function start(ids: number[], name?: string) {
    await create(ids, name)
    browse({ view: '最近沟通' })
  }
  return <section className="chat-inbox" aria-label="会话列表">
    <div className="chat-inbox-title">
      <div className="presence-heading"><h2>即时沟通</h2><PresencePicker /></div>
      {preferences}
      <IconButton name="查找会话" icon={Search} onClick={() => find(true)} />
      {writable && <>
        <IconButton name="发起会话" icon={Plus} onClick={() => setCreating({ kind: 'chat' })} />
        <button className="btn primary chat-create-group" aria-label="创建群聊" title="创建群聊" onClick={() => setCreating({ kind: 'group' })}>
          <UsersRound size={16} /><span>创建群聊</span>
        </button>
      </>}
    </div>
    <div className="chat-views" role="group" aria-label="沟通视图">
      {views.map(item => <button key={item} aria-label={item} aria-pressed={view === item} onClick={() => browse({ view: item })}>
        {item}{item === '最近沟通' && unread && view !== item && <span aria-label="有未读消息" />}
        {item === '好友' && requests > 0 && <span aria-label={requests + ' 条好友申请'} />}
      </button>)}
    </div>
    {view === '好友' ? <Friends active={new Set(enabled)} direct={writable ? id => start([id]) : undefined} refresh={refresh} /> :
    view !== '最近沟通' ? <Directory key={view} org={view === '组织架构'} enabled={enabled} refresh={refresh}
      direct={writable ? id => start([id]) : undefined} create={setCreating} /> : recentList()}
    {finding && <FindRoom rows={rows} close={() => find(false)} open={async room => {
      if (room.dismissed) await props.changeInbox(room.id, { kind: 'restore' })
      browse({ view: '最近沟通' })
      props.select(room.id)
    }} />}
    {creating && writable && <PeopleDialog close={() => setCreating(undefined)} picker={creating} submit={start} enabled={enabled} />}
  </section>
}
