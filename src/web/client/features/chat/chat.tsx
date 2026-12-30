import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, BellOff, ChevronRight, CircleAlert, History, LoaderCircle, Megaphone, MessageSquareOff, Search, Settings2, UsersRound, X,
} from 'lucide-react'
import { canChat } from '../../../../shared/permissions.mjs'
import type { MessageFilter } from '../../../../shared/chat-types'
import { issueKey } from '../../../../shared/workspace.mjs'
import { chatFiles, chatPreview } from '../../../../shared/chat-content.mjs'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, SelectionGroup, useLayer } from '../../ui/controls'
import { Avatar, memberCaption, memberTitle } from '../../ui/people'
import { SearchForm } from '../../ui/search-form'
import type { ChatMessage, ChatRoom } from './chat-model'
import type { ChatApi } from './chat-api'
import { foldedView, historyFilters, useChatView, type HistoryView } from './chat-view'
import type { ChatState } from './use-chat'
import { Conversation } from './conversation'
import { OnlineCount, PresenceLabel } from './presence'
import { ContactHome } from './contact-profile'
import { AnnouncementBar, AnnouncementDialog } from './announcement'
import { CardDirectory } from './share-card'
import { GroupSettings } from './group-settings'
import { GroupMessageManager } from './group-message-manager'
import { Inbox, MembersPanel, RoomAvatar, roomName } from './inbox'
import { MemberActions } from './member-actions'
import { MessageLabels } from './message-actions'
import { FriendActionButton, FriendProvider } from './friend-actions'
import { SenderRole } from './sender-role'
import './chat.css'

function Results({ api, room, query, sender, filter, locate }: {
  api: ChatApi; room: ChatRoom; query: string; sender?: number; locate: (id: number) => void
  filter?: MessageFilter
}) {
  const { members } = useApp()
  const [items, setItems] = useState<ChatMessage[]>([])
  const [before, next] = useState<number>()
  const [more, setMore] = useState(false)
  const [busy, wait] = useState(true)
  const [error, report] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const page = await api.history(room.id, { q: query, sender, filter, before }, controller.signal)
        if (controller.signal.aborted) return
        setItems((old) => [...(before ? old : []), ...page.messages.reverse()])
        setMore(page.more)
        report('')
      } catch (reason) {
        if (!controller.signal.aborted) report((reason as Error).message)
      } finally {
        if (!controller.signal.aborted) wait(false)
      }
    }, before || !query ? 0 : 220)
    return () => { clearTimeout(timer); controller.abort() }
  }, [api, room.id, query, sender, filter, before, attempt])
  useEffect(() => {
    function invalidate(event: Event) {
      const id = (event as CustomEvent).detail?.recalled
      if (id) setItems((rows) => rows.filter((row) => row.id !== id))
    }
    window.addEventListener('sib-chat', invalidate)
    return () => window.removeEventListener('sib-chat', invalidate)
  }, [])
  return <div className="chat-inbox-list chat-results" aria-busy={busy}>
    {items.map((message) => {
      const member = members.find((m) => m.id === message.sender)
      const text = [chatPreview(message.text, chatFiles(message), message.page, message.card, message.forward), message.file?.name,
        query && message.images?.find((image) => image.name.toLowerCase().includes(query.toLowerCase()))?.name,
        message.issue && issueKey(message.issue)].filter(Boolean).join(' ')
      const start = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1
      return <button key={message.id} className="chat-match" onClick={() => locate(message.id)}>
        <span><Avatar member={member} size={22} />
          <strong className="truncate" title={member && memberTitle(member)}>{room.cards?.[message.sender] || member?.name || '前成员'}</strong>
          <SenderRole room={room} member={member} />
          <small>{stamp(message.created)}</small>
        </span>
        <MessageLabels featured={message.featured} todo={message.todo} />
        <span>{start < 0 ? text : <>
          {start > 24 && '…'}{text.slice(Math.max(0, start - 24), start)}
          <mark>{text.slice(start, start + query.length)}</mark>{text.slice(start + query.length)}
        </>}</span>
      </button>
    })}
    <div className="chat-search-state" role="status">
      {busy ? '正在搜索…' : error ? <>{error}
        <button className="link" onClick={() => { wait(true); retry(attempt + 1) }}>重试</button></> :
        more ? <button className="link" onClick={() => { wait(true); next(items.at(-1)?.id) }}>查看更多结果</button> :
        !items.length ? '没有找到相关消息' : '已显示全部结果'}
    </div>
  </div>
}

function HistoryPanel({ api, room, locate, close, panel, show }: {
  api: ChatApi; room: ChatRoom; locate: (id: number) => void; close: () => void
  panel: HistoryView; show: (panel: HistoryView) => void
}) {
  const { members } = useApp()
  const { sender, query: value = '', filter } = panel
  const author = members.find((m) => m.id === sender)
  const update = (query: string) => show({ ...panel, query })
  const input = useRef<HTMLInputElement>(null)
  const query = value.trim()
  const [revision, refresh] = useState(0)
  return <div className="chat-members">
    <div className="chat-inbox-title">
      <h3>查找聊天记录</h3>
      <IconButton name="关闭查找" icon={X} onClick={close} />
    </div>
    {room.kind !== 'direct' && <SelectionGroup className="switcher chat-history-tabs" aria-label="群消息分类">
      {historyFilters.map(([key, title]) =>
        <button key={title} aria-pressed={filter === key} className={filter === key ? 'selected' : ''}
          onClick={() => show({ ...panel, filter: key })}>{title}</button>)}
    </SelectionGroup>}
    <SearchForm className="chat-filters compact" label="聊天记录筛选" disabled={!value && !sender && !filter}
      onRefresh={() => refresh(n => n + 1)} onReset={() => { show({ kind: 'search' }); input.current?.focus() }}>
      <div className="chat-inbox-search">
        <Search size={16} />
        <input ref={input} type="search" autoFocus={!sender || matchMedia('(pointer: fine)').matches}
          aria-label="搜索聊天记录" placeholder="搜索消息、文件或缺陷" title="搜索消息、文件名或缺陷编号"
          maxLength={200} value={value} onChange={(e) => update(e.target.value)} />
        {value && <IconButton name="清空关键词" icon={X} onClick={() => { update(''); input.current?.focus() }} />}
      </div>
    </SearchForm>
    {sender && <div className="chat-sender-filter">
      <small>发送人</small>
      <button aria-label="清除发送人筛选" onClick={() => { show({ ...panel, sender: undefined }); input.current?.focus() }}>
        <Avatar member={author} size={20} />
        <span className="truncate" title={author && memberTitle(author)}>{room.cards?.[sender] ?? author?.name ?? '前成员'}</span><X size={14} />
      </button>
    </div>}
    {query || sender || filter ? <Results key={[room.messageVersion, revision, filter, sender, query].join(':')}
      room={room} query={query} sender={sender} filter={filter} api={api} locate={locate} /> :
      <div className="chat-search-state"><History size={28} />当前会话的聊天记录</div>}
  </div>
}

function useNarrow() {
  const [media] = useState(() => matchMedia('(max-width: 760px)'))
  const [narrow, set] = useState(media.matches)
  useEffect(() => {
    const changed = () => set(media.matches)
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [media])
  return narrow
}

type Props = {
  chat: ChatState; memory?: Map<string, unknown>; compact?: boolean; visible: boolean
  expandChat?: () => void; viewMoments?: (member: number) => void
}

export default function Chat({ chat, memory, compact, visible, expandChat, viewMoments }: Props) {
  const { user, project, members, toast } = useApp()
  const { api, rooms, error, refresh } = chat
  const writable = canChat(user, project.id)
  const mobile = useNarrow()
  const narrow = compact ?? mobile
  const recentOnly = !!expandChat
  const [inFolder, setInFolder] = useState(false)
  useEffect(() => { if (!recentOnly) setInFolder(false) }, [recentOnly])
  const layout = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState(() => !!memory?.get('chatMember'))
  const { state, update, focus, show } = useChatView(api, pending)
  const { selected, focusId, panel, view } = state
  const [settings, editGroup] = useState<{ id: string; notificationsOnly?: boolean }>()
  const [managingGroups, manageGroups] = useState(false)
  const [profileId, viewProfile] = useState<number>()
  const contact = profileId && chat.enabled.includes(profileId) && members.find(m => m.id === profileId && m.id !== user.id)
  const [announcing, announce] = useState(false)
  const editing = rooms?.find((r) => r.id === settings?.id && !r.dismissed && r.kind !== 'direct')
  const side = useRef<HTMLDivElement>(null)
  const close = () => show(undefined)
  const current = rooms?.find((r) => r.id === selected)
  const room = current?.dismissed ? undefined : current
  const silenced = !!room?.silenced?.includes(user.id)
  useLayer(side, !recentOnly && !!panel && !!room, close)

  function select(id: string) {
    // The compact window hides its room list. Keep keyboard focus in chat
    // without opening the on-screen keyboard or stealing it from the workspace.
    if (compact && id && layout.current?.contains(document.activeElement)) layout.current.focus({ preventScroll: true })
    if (id && expandChat) {
      update({ view: inFolder ? foldedView : '最近沟通' })
      expandChat()
    }
    update({ selected: id, panel: undefined, focusId: undefined })
    announce(false)
  }
  async function create(ids: number[], name?: string) {
    const room = await api.create(ids, name)
    chat.upsert(room)
    refresh()
    select(room.id)
  }
  useEffect(() => {
    const peer = memory?.get('chatMember') as number | undefined
    if (!peer || !memory) return
    memory.delete('chatMember')
    void create([peer]).catch((reason) => toast(reason.message)).finally(() => setPending(false))
  }, [memory])
  useEffect(() => {
    if (rooms && selected && !room && !error && !pending) {
      select('')
      if (!current?.dismissed) toast('你已不在该会话中')
    }
  }, [rooms, selected, room, current, error, pending])
  useEffect(() => {
    if (!rooms || narrow || pending || selected !== undefined) return
    const visible = rooms.filter((r) => {
      const { folded, blocked } = chat.activity(r)
      return !r.dismissed && !folded && !blocked
    })
    const candidate = visible.find((r) => chat.activity(r).attention) ?? visible[0]
    if (candidate) select(candidate.id)
  }, [rooms, narrow, pending, selected, chat.activity])

  const peer = room?.kind === 'direct' && members.find((m) => m.id !== user.id && room.members.includes(m.id))
  const personal = peer ? chat.profiles[peer.id] : undefined
  const activity = room && chat.activity(room)
  if (!rooms) return <div className="chat-state" role="status">
    {error ? <><CircleAlert size={24} />{error}<button className="link" onClick={refresh}>重试</button></> :
      <><LoaderCircle size={22} className="thread-spinner" />正在连接会话…</>}
  </div>
  return <FriendProvider chat={chat} writable={writable} viewProfile={viewProfile}>
  <div className="chat-layout" ref={layout} tabIndex={compact === undefined ? undefined : -1}>
    {error && <div className="chat-warning" role="alert"><CircleAlert size={15} />{error}
      <button className="link" onClick={refresh}>重新连接</button></div>}
    <div className="chat-columns" data-narrow={narrow}>
      <div className="chat-index" hidden={!recentOnly && narrow && !!room}>
        <Inbox {...chat} rooms={rooms} selected={recentOnly ? '' : selected ?? ''} select={select}
          manageGroups={() => manageGroups(true)}
          settings={(id, notificationsOnly) => editGroup({ id, notificationsOnly })}
          announcement={id => { select(id); announce(true) }}
          recentOnly={recentOnly} view={recentOnly ? (inFolder ? foldedView : '最近沟通') : view}
          browse={recentOnly ? change => setInFolder(change.view === foldedView) : update}
          create={create} writable={writable} />
      </div>
      {!recentOnly && room ? <MemberActions key={room.id + ':' + room.clearedThrough} active={visible && room.kind !== 'direct'} room={room}
        manage={writable && !silenced ? async (members, change) => {
          chat.upsert(await api.manage(room.id, members, change))
          refresh()
        } : undefined}
        direct={writable ? (id) => create([id]) : undefined}
        history={(sender) => show({ kind: 'search', sender })}
        compose={() => { focus(undefined); close() }}>
        <div className="chat-content">
          <div className="chat-heading">
            {narrow && <IconButton icon={ArrowLeft} name="返回会话列表" onClick={() => select('')} />}
            {peer ? <button className="contact-avatar" title="查看个人主页" aria-label={'查看' + peer.name + '的主页'}
              onClick={() => viewProfile(peer.id)}><RoomAvatar room={room} size={36} /></button> :
              <RoomAvatar room={room} size={36} />}
            <div className="grow">
              <div className="chat-name">
                {peer ? <h2 className="truncate"><button className="contact-heading" title="查看个人主页" aria-label="查看个人主页"
                  onClick={() => viewProfile(peer.id)}>
                  <span className="truncate">{personal?.remark || peer.name}</span><ChevronRight size={14} />
                </button></h2> :
                  <h2 className="truncate" title={roomName(room, members, user.id)}>{roomName(room, members, user.id)}</h2>}
                {(personal?.blocked || activity?.blocked) && <MessageSquareOff size={14} aria-label="已屏蔽消息" />}
                {activity?.mute && <BellOff size={14} aria-label="消息免打扰" />}
              </div>
              <small className="truncate" title={peer ? memberTitle(peer) : room.remark ? room.name : undefined}>
                {peer ? <><PresenceLabel id={peer.id} />{memberCaption(peer, personal?.remark)}</> :
                  <>{room.remark ? room.name : room.kind === 'project' ? '项目成员' : '群聊'} · {room.members.length} 人
                    <OnlineCount ids={room.members} /></>}</small>
            </div>
            {peer && chat.enabled.includes(peer.id) && <FriendActionButton member={peer} />}
            {room.kind !== 'direct' && <IconButton name="群公告" icon={Megaphone}
              onClick={() => announce(true)} />}
            <IconButton name="查找聊天记录" icon={Search} aria-pressed={panel?.kind === 'search'}
              title={room.kind === 'direct' ? '查找聊天记录' : '查找聊天记录、精华与待办'}
              onClick={() => show(panel?.kind === 'search' ? undefined : { kind: 'search' })} />
            {room.kind !== 'direct' && <IconButton name="会话成员" icon={UsersRound} aria-pressed={panel?.kind === 'people'}
              onClick={() => show(panel?.kind === 'people' ? undefined : { kind: 'people' })} />}
            {room.kind !== 'direct' && <IconButton name="群聊设置" title="群聊设置" icon={Settings2}
              onClick={() => editGroup({ id: room.id })} />}
          </div>
          {room.announcement && activity?.announcement && <AnnouncementBar room={room} open={() => announce(true)} />}
          {announcing && room.kind !== 'direct' && <AnnouncementDialog room={room} close={() => announce(false)}
            writable={writable && !silenced} save={async change => {
              try {
                chat.upsert(await api.announcement(room.id, change))
              } finally {
                refresh()
              }
            }} />}
          <CardDirectory rooms={rooms} enabled={chat.enabled} open={async (target) => {
            if (target.dismissed) await chat.changeInbox(target.id, { kind: 'restore' })
            select(target.id)
          }}>
            <Conversation key={room.id + ':' + focusId} chat={chat} room={room} writable={writable && !silenced}
              select={select} active={visible}
              visible={visible && !panel && !editing && !managingGroups && !announcing && !contact} focusId={focusId} locate={focus} />
          </CardDirectory>
        </div>
        {panel && <>
          <div className="chat-shade" onClick={close} />
          <div className="chat-side" ref={side} role="dialog" aria-label={panel.kind === 'people' ? '会话成员' : '查找聊天记录'}
            onBlurCapture={event => {
              // Release the panel's keyboard layer when work resumes outside the floating window.
              if (compact !== undefined && event.relatedTarget instanceof Element &&
                event.relatedTarget.closest('.stage, #workspace-nav')) close()
            }}>
            {panel.kind === 'people' ?
              <MembersPanel room={room} close={close} writable={writable && !silenced} enabled={chat.enabled}
                query={panel.query ?? ''} setQuery={query => show({ ...panel, query })}
                add={async (ids) => { chat.upsert(await api.add(room.id, ids)); refresh() }} /> :
              <HistoryPanel room={room} api={api} close={close} panel={panel} show={show}
                locate={(id) => { focus(id); close() }} />}
          </div>
        </>}
      </MemberActions> : !narrow && <div className="chat-state" role="status">{pending ? '正在发起会话…' : '请选择会话'}</div>}
    </div>
    {contact && <ContactHome key={contact.id} member={contact} initial={chat.profileFor(contact.id)}
      close={() => viewProfile(undefined)} save={profile => chat.saveProfile(contact.id, profile)}
      direct={writable ? async () => {
        await create([contact.id])
        update({ view: '最近沟通' })
      } : undefined}
      moments={viewMoments && (() => viewMoments(contact.id))} />}
    {managingGroups && <GroupMessageManager key={api.actor + ':' + api.project} rooms={rooms} activity={chat.activity}
      save={chat.saveGroupPolicies} close={() => manageGroups(false)} />}
    {editing && <GroupSettings key={editing.id} room={editing} close={() => editGroup(undefined)}
      delivery={chat.activity(editing).delivery} notificationsOnly={settings?.notificationsOnly}
      writable={writable && !editing.silenced?.includes(user.id)}
      save={async (changes) => {
        await chat.saveGroup(editing.id, changes)
        toast('群聊设置已保存')
      }} />}
  </div></FriendProvider>
}
