import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, BellOff, CircleAlert, History, LoaderCircle, Search, UsersRound, X,
} from 'lucide-react'
import { canChat } from '../../../../shared/permissions.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { chatPreview } from '../../../../shared/chat-content.mjs'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, useLayer } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { SearchForm } from '../../ui/search-form'
import type { ChatMessage, ChatRoom } from './chat-model'
import type { ChatApi } from './chat-api'
import type { ChatState } from './use-chat'
import { Conversation } from './conversation'
import { Inbox, MembersPanel, RoomAvatar, roomName } from './inbox'
import { MemberActions } from './member-actions'
import { SenderRole } from './sender-role'
import './chat.css'

function Results({ api, room, query, sender, locate }: {
  api: ChatApi; room: ChatRoom; query: string; sender?: number; locate: (id: number) => void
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
        const page = await api.history(room.id, { q: query, sender, before }, controller.signal)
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
  }, [api, room.id, query, sender, before, attempt])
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
      const text = [chatPreview(message.text, message.images), message.file?.name,
        query && message.images?.find((image) => image.name.toLowerCase().includes(query.toLowerCase()))?.name,
        message.issue && issueKey(message.issue)].filter(Boolean).join(' ')
      const start = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1
      return <button key={message.id} className="chat-match" onClick={() => locate(message.id)}>
        <span><Avatar member={member} size={22} />
          <strong className="truncate">{member?.name || '前成员'}</strong>
          <SenderRole room={room} member={member} />
          <small>{stamp(message.created)}</small>
        </span>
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

function HistoryPanel({ api, room, locate, close, sender, clearSender }: {
  api: ChatApi; room: ChatRoom; locate: (id: number) => void; close: () => void
  sender?: number; clearSender: () => void
}) {
  const { members } = useApp()
  const author = members.find((m) => m.id === sender)
  const [value, update] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const query = value.trim()
  const [revision, refresh] = useState(0)
  return <div className="chat-members">
    <div className="chat-inbox-title">
      <h3>查找聊天记录</h3>
      <IconButton name="关闭查找" icon={X} onClick={close} />
    </div>
    <SearchForm className="chat-filters compact" label="聊天记录筛选" disabled={!value && !sender} onRefresh={() => refresh(n => n + 1)}
      onReset={() => { update(''); clearSender(); input.current?.focus() }}>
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
      <button aria-label="清除发送人筛选" onClick={() => { clearSender(); input.current?.focus() }}>
        <Avatar member={author} size={20} />
        <span className="truncate">{author?.name ?? '前成员 #' + sender}</span><X size={14} />
      </button>
    </div>}
    {query || sender ? <Results key={[revision, sender, query].join(':')} room={room} query={query} sender={sender}
      api={api} locate={locate} /> :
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

type Props = { chat: ChatState; memory: Map<string, unknown>; visible: boolean }
type Panel = { kind: 'search'; sender?: number } | { kind: 'people' }

export default function Chat({ chat, memory, visible }: Props) {
  const { user, project, members, toast } = useApp()
  const { api, rooms, error, refresh } = chat
  const writable = canChat(user, project.id)
  const narrow = useNarrow()
  const [selected, choose] = useState(() => memory.get('chatRoom') as string | undefined)
  const [pending, setPending] = useState(() => !!memory.get('chatMember'))
  const [focusId, focus] = useState<number>()
  const [panel, show] = useState<Panel>()
  const side = useRef<HTMLDivElement>(null)
  const close = () => show(undefined)
  const room = rooms?.find((r) => r.id === selected)
  useLayer(side, !!panel && !!room, close)

  function select(id: string) {
    memory.set('chatRoom', id)
    choose(id)
    close()
    focus(undefined)
  }
  async function create(ids: number[], name?: string) {
    const room = await api.create(ids, name)
    chat.upsert(room)
    refresh()
    select(room.id)
  }
  useEffect(() => {
    const peer = memory.get('chatMember') as number | undefined
    if (!peer) return
    memory.delete('chatMember')
    void create([peer]).catch((reason) => toast(reason.message)).finally(() => setPending(false))
  }, [memory])
  useEffect(() => {
    if (!rooms || narrow || pending || selected) return
    const candidate = rooms.find((r) => r.unread && !chat.muted.includes(r.id)) ?? rooms[0]
    if (candidate) select(candidate.id)
  }, [rooms, narrow, pending, selected])

  const peer = room?.kind === 'direct' && members.find((m) => m.id !== user.id && room.members.includes(m.id))
  if (!rooms) return <div className="chat-state" role="status">
    {error ? <><CircleAlert size={24} />{error}<button className="link" onClick={refresh}>重试</button></> :
      <><LoaderCircle size={22} className="thread-spinner" />正在连接会话…</>}
  </div>
  return <div className="chat-layout">
    {error && <div className="chat-warning" role="alert"><CircleAlert size={15} />{error}
      <button className="link" onClick={refresh}>重新连接</button></div>}
    <div className="chat-columns">
      <div className="chat-index" hidden={narrow && !!room}>
        <Inbox {...chat} rooms={rooms} selected={selected ?? ''} select={select} create={create} writable={writable} />
      </div>
      {room ? <MemberActions key={room.id} active={visible && room.kind !== 'direct'}
        direct={writable ? (id) => create([id]) : undefined}
        history={(sender) => show({ kind: 'search', sender })}
        compose={() => { focus(undefined); close() }}>
        <div className="chat-content">
          <div className="chat-heading">
            {narrow && <IconButton icon={ArrowLeft} name="返回会话列表" onClick={() => select('')} />}
            <RoomAvatar room={room} size={36} />
            <div className="grow">
              <div className="chat-name">
                <h2 className="truncate" title={roomName(room, members, user.id)}>{roomName(room, members, user.id)}</h2>
                {chat.muted.includes(room.id) && <BellOff size={14} aria-label="消息免打扰" />}
              </div>
              <small className="truncate">{peer ? peer.roleName ?? peer.role : (room.kind === 'project' ? '项目全员' : '群聊') +
                ' · ' + room.members.length + ' 人'}</small>
            </div>
            <IconButton name="查找聊天记录" icon={Search} aria-pressed={panel?.kind === 'search'}
              onClick={() => show(panel?.kind === 'search' ? undefined : { kind: 'search' })} />
            {room.kind !== 'direct' && <IconButton name="会话成员" icon={UsersRound} aria-pressed={panel?.kind === 'people'}
              onClick={() => show(panel?.kind === 'people' ? undefined : { kind: 'people' })} />}
          </div>
          <Conversation key={room.id + ':' + focusId} chat={chat} room={room} writable={writable}
            visible={visible && !panel} focusId={focusId} locate={focus} />
        </div>
        {panel && <>
          <div className="chat-shade" onClick={close} />
          <div className="chat-side" ref={side} role="dialog" aria-label={panel.kind === 'people' ? '会话成员' : '查找聊天记录'}>
            {panel.kind === 'people' ?
              <MembersPanel room={room} close={close} writable={writable}
                enabled={rooms.find((r) => r.kind === 'project')?.members ?? []}
                add={async (ids) => { chat.upsert(await api.add(room.id, ids)); refresh() }} /> :
              <HistoryPanel room={room} api={api} close={close} sender={panel.sender} clearSender={() => show({ kind: 'search' })}
                locate={(id) => { focus(id); close() }} />}
          </div>
        </>}
      </MemberActions> : !narrow && <div className="chat-state" role="status">{pending ? '正在发起会话…' : '请选择会话'}</div>}
    </div>
  </div>
}
