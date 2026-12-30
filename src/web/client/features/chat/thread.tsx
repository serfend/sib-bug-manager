import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EditorView } from 'prosemirror-view'
import {
  ArrowDown, ArrowUpRight, Bug, Check, CheckCheck, ChevronUp, CircleAlert, Copy, Ellipsis, LoaderCircle,
  LockKeyhole, MessageSquareText, Reply, RotateCcw, Undo2,
} from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { mentions } from '../../../../shared/mentions.mjs'
import { chatParts } from '../../../../shared/chat-content.mjs'
import { stamp } from '../../core/time'
import { useApp, type Issue, type Member } from '../../core/workspace'
import { MenuItem, Popup } from '../../ui/controls'
import { Priority, Status } from '../../ui/issue-fields'
import { Avatar } from '../../ui/people'
import type { ChatMessage, ChatRoom, ThreadProps } from './chat-model'
import { SenderRole } from './sender-role'
import { ThreadComposer } from './thread-composer'
import { useThreadDraft } from './thread-draft'
import { ThreadMedia } from './thread-media'
import './thread.css'

const hm = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const day = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
function dateLabel(time: number) {
  const today = new Date(), date = new Date(time)
  if (today.toDateString() === date.toDateString()) return '今天'
  const year = today.getFullYear()
  today.setDate(today.getDate() - 1)
  if (today.toDateString() === date.toDateString()) return '昨天'
  return (date.getFullYear() === year ? '' : date.getFullYear() + '年') + day.format(date)
}

function IssueLink({ id, item }: { id: number; item?: Issue }) {
  const { open } = useApp()
  return <button className="thread-issue" disabled={!item} onClick={() => open(id)}>
    <span><Bug size={16} />{issueKey(id)}<span className="grow" />
      {item && <><Priority value={item.priority} /><ArrowUpRight size={15} /></>}
    </span>
    <strong>{item?.title ?? '缺陷不可用'}</strong>
    {item && <Status value={item.state} workflow={item.workflow} />}
  </button>
}

function Receipt({ room, message, people }: {
  room: ChatRoom; message: ChatMessage; people: Map<number, Member>
}) {
  const others = room.members.filter((id) => id !== message.sender)
  if (!others.length) return null
  const read = others.filter((id) => room.read[id] >= message.id)
  const complete = read.length === others.length
  const icon = complete ? <CheckCheck size={14} /> : <Check size={14} />
  if (room.kind === 'direct') return (
    <span className="thread-receipt" data-read={complete}>{icon}{complete ? '已读' : '未读'}</span>
  )
  const label = complete ? '全部已读' : read.length + '/' + others.length + ' 已读'
  return <Popup name="查看已读成员" tip="查看已读成员" align="right" wide={234}
    className="thread-receipt" trigger={<>{icon}{label}</>}>
    {() => <div className="thread-readers">
      {['未读', '已读'].map((name, index) => {
        const group = index ? read : others.filter((id) => !(room.read[id] >= message.id))
        return group.length > 0 && <div key={name}>
          <div className="menu-label">{name} · {group.length}</div>
          {group.map((id) => <div key={id} className="person">
            <Avatar member={people.get(id)} size={22} />
            <span className="truncate">{people.get(id)?.name ?? '前成员 #' + id}</span>
          </div>)}
        </div>
      })}
    </div>}
  </Popup>
}

function MessageActions({ message, quote, recall }: {
  message: ChatMessage; quote?: () => void; recall?: ThreadProps['recall']
}) {
  const { toast } = useApp()
  const canRecall = recall && Date.now() - message.created < 120000
  if (!canRecall && !message.text && !quote) return null
  async function copy() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(message.text)
      else {
        // Intranet HTTP deployments do not have access to the Clipboard API.
        const field = document.createElement('textarea')
        field.style.cssText = 'position:fixed;inset:0;opacity:0;pointer-events:none'
        field.value = message.text
        field.readOnly = true
        document.body.append(field)
        try {
          field.select()
          if (!document.execCommand('copy')) throw Error()
        } finally {
          field.remove()
        }
      }
      toast('已复制消息')
    } catch { toast('无法写入剪贴板，请手动复制') }
  }
  return <Popup name="消息操作" tip="消息操作" className="icon-btn thread-actions" wide={146} trigger={<Ellipsis size={17} />}>
    {(close) => <>
      {quote && <MenuItem onClick={() => { close(); quote() }}><Reply size={15} />引用回复</MenuItem>}
      {message.text && <MenuItem onClick={() => { close(); void copy() }}><Copy size={15} />复制文本</MenuItem>}
      {canRecall && Date.now() - message.created < 120000 && <MenuItem onClick={() => {
        close()
        recall(message.id).catch((error) => toast(error instanceof Error ? error.message : '撤回失败'))
      }}><Undo2 size={15} />撤回消息</MenuItem>}
    </>}
  </Popup>
}

function MessageBody({ message, file, highlight }: {
  message: ChatMessage; file: ThreadProps['file']; highlight: string
}) {
  const { id, text, images } = message
  if (!text && !images?.length) return null
  if (!text && images?.length === 1) return <ThreadMedia id={id} file={images[0]} fetchFile={file} />

  const trailing = text.endsWith('\n') && images?.at(-1)?.offset !== text.length
  return <p dir="auto" data-trailing={trailing}>{chatParts(text, images).map((part, index, parts) => {
    const before = parts[index - 1], after = parts[index + 1]
    if (typeof part !== 'string') {
      const ownLine = (!before || typeof before === 'string' && before.endsWith('\n')) &&
        (!after || typeof after === 'string' && after.startsWith('\n'))
      return <ThreadMedia key={'image-' + part.position} id={id} file={part} fetchFile={file} compact={!ownLine} />
    }
    const label = before && after && !part.includes('\n') && part.trim().length <= 12
    if (!mentions(part, highlight)) return label ? <span key={index} className="thread-label">{part}</span> : part
    return <span key={index}>{part.split('@' + highlight).map((piece, i) =>
      <span key={i}>{i > 0 && <mark>@{highlight}</mark>}{piece}</span>)}</span>
  })}</p>
}

function Message({ message, room, people, item, file, recall, quote, locate }: {
  message: ChatMessage; room: ChatRoom; people: Map<number, Member>; item?: Issue
  file: ThreadProps['file']; recall?: ThreadProps['recall']; quote?: () => void; locate: (id: number) => void
}) {
  const { user } = useApp()
  const { sender, created, reply, issue } = message
  const member = people.get(sender)
  const mine = sender === user.id
  const name = member?.name ?? '前成员 #' + sender
  if (message.recalled) return <div className="thread-notice">{mine ? '你' : name}撤回了一条消息</div>
  return <div className="thread-message" data-mine={mine}>
    <Avatar member={member} size={34} />
    <div className="thread-copy">
      <div className="thread-meta">
        {!mine && <strong className="truncate" title={name}>{name}</strong>}
        <SenderRole room={room} member={member} />
        <time title={stamp(created)} dateTime={new Date(created).toISOString()}>{hm.format(created)}</time>
        {mine && <Receipt message={message} room={room} people={people} />}
      </div>
      <div className="thread-line">
        <div className="thread-bubble">
          {reply && <button className="thread-quote" onClick={() => locate(reply.id)} title="查看原消息">
            <span className="truncate">{people.get(reply.sender)?.name ?? '前成员'}：
              {reply.recalled ? '原消息已撤回' : reply.text || '[消息]'}</span>
          </button>}
          {message.file && <ThreadMedia id={message.id} file={message.file} fetchFile={file} />}
          {issue && <IssueLink id={issue} item={item} />}
          <MessageBody message={message} file={file} highlight={mine ? '' : user.name} />
        </div>
        <MessageActions message={message} quote={quote} recall={mine ? recall : undefined} />
      </div>
    </div>
  </div>
}

function useTimeline({ messages, focusId, locate, read }: ThreadProps, actor: number) {
  const viewport = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const previous = useRef<{ first: number; last: number; offset: number }>(null)
  const [away, setAway] = useState(false)
  const [highlight, highlightMessage] = useState(focusId)
  const first = messages[0]?.id
  const last = messages.at(-1)

  function row(id: number) {
    return viewport.current?.querySelector<HTMLElement>('[data-message="' + id + '"]')
  }
  function center(id: number) {
    const target = row(id)
    if (!target) return locate(id)
    target.scrollIntoView({ block: 'center' })
    highlightMessage(id)
  }
  function bottom() {
    const box = viewport.current!
    box.scrollTop = box.scrollHeight
    pinned.current = true
    highlightMessage(undefined)
  }

  useLayoutEffect(() => {
    const box = viewport.current
    if (!box || !last) return
    const before = previous.current
    // Anchor the previous first row when prepending a page, independently of
    // concurrent deliveries at the opposite edge of the timeline.
    if (!before && focusId) row(focusId)?.scrollIntoView({ block: 'center' })
    else if (!before || (last.id !== before.last && last.sender === actor)) bottom()
    else if (first !== before.first && row(before.first)) box.scrollTop += row(before.first)!.offsetTop - before.offset
    else if (pinned.current && !focusId) bottom()
    previous.current = { first, last: last.id, offset: row(first)?.offsetTop ?? 0 }

    function sync() {
      if (!box?.clientHeight || !last || focusId) return
      const near = box.scrollHeight - box.clientHeight - box.scrollTop <= 12
      pinned.current = near
      setAway(!near)
      if (near && document.visibilityState === 'visible') read(last.id)
    }
    const observer = new ResizeObserver(() => {
      if (pinned.current && !focusId) box.scrollTop = box.scrollHeight
      sync()
    })
    observer.observe(box)
    observer.observe(box.firstElementChild!)
    box.addEventListener('scroll', sync)
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      observer.disconnect()
      box.removeEventListener('scroll', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [first, last?.id, last?.sender, focusId, actor, read])
  return { viewport, highlight, center, bottom, away }
}

// Draft edits should not re-render the growing list of message bodies and receipts.
const Timeline = memo(function Timeline({ props, quote }: { props: ThreadProps; quote?: (id: number) => void }) {
  const { room, messages, loading, error, more, older, retry, recall, file, writable, focusId } = props
  const { user, members, issues } = useApp()
  const { viewport, highlight, center, bottom, away } = useTimeline(props, user.id)
  const people = useMemo(() => new Map(members.map((m) => [m.id, m])), [members])
  const byId = useMemo(() => new Map(issues.map((issue) => [issue.id, issue])), [issues])
  const [boundary, setBoundary] = useState<number>()
  useLayoutEffect(() => {
    if (boundary !== undefined || !messages.length || focusId) return
    const incoming = messages.filter((m) => m.sender !== user.id && !m.recalled)
    setBoundary(props.initialUnread ? incoming.at(-props.initialUnread)?.id ?? incoming[0]?.id ?? 0 : 0)
  }, [messages, focusId, boundary, props.initialUnread, user.id])

  return <>
    {error && <div className="thread-error" role="alert">
      <CircleAlert size={15} />{error}<button className="link" onClick={retry}><RotateCcw size={14} />重试</button>
    </div>}
    <div className="thread-history" ref={viewport} role="log" aria-label="聊天记录" aria-busy={loading}>
      <div className="thread-list">
        {(more || loading) && messages.length > 0 && (
          <button className="thread-older" onClick={older} disabled={loading}>
            {loading ? <LoaderCircle className="thread-spinner" size={14} /> : <ChevronUp size={14} />}
            {loading ? '正在加载' : '查看更早消息'}
          </button>
        )}
        {!messages.length && !error && (
          <div className="thread-empty">
            {loading ? <LoaderCircle className="thread-spinner" size={22} /> :
              <><MessageSquareText size={35} />{focusId ? '未找到这条消息' : '还没有消息'}</>}
          </div>
        )}
        {messages.map((message, index) => {
          const date = dateLabel(message.created)
          const showDate = !index || date !== dateLabel(messages[index - 1].created)
          return <div key={message.id}>
            {showDate && <div className="thread-date">{date}</div>}
            {message.id === boundary && <div className="thread-unread">以下是新消息</div>}
            <div className="thread-row" data-message={message.id} data-target={message.id === highlight}>
              <Message message={message} room={room} people={people} item={byId.get(message.issue ?? -1)}
                file={file} recall={writable && !focusId ? recall : undefined} locate={center}
                quote={quote ? () => quote(message.id) : undefined} />
            </div>
          </div>
        })}
      </div>
    </div>
    {away && <div className="thread-jump">
      <button className="btn" onClick={bottom}><ArrowDown size={15} />{room.unread ? room.unread + ' 条新消息' : '回到最新'}</button>
    </div>}
  </>
})

export function Thread(props: ThreadProps) {
  const { room, send, writable, focusId, latest, messages } = props
  const { user, project } = useApp()
  const editor = useRef<EditorView>(null)
  const state = useThreadDraft(user.id, project.id, room.id)
  const { update, draft } = state
  const quote = useCallback((replyTo: number) => {
    update({ replyTo })
    editor.current?.focus()
  }, [update])
  const reply = draft.replyTo ? messages.find((message) => message.id === draft.replyTo) : undefined
  return <div className="thread-pane">
    <Timeline props={props} quote={writable && !focusId && !draft.busy ? quote : undefined} />
    {focusId ? (
      <div className="thread-footer"><button className="link" onClick={latest}><ArrowDown size={16} />回到最新</button></div>
    ) : writable ? <ThreadComposer state={state} editor={editor} room={room} send={send} reply={reply} /> :
      <div className="thread-footer"><LockKeyhole size={15} />当前会话只读</div>}
  </div>
}
