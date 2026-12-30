import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EditorView } from 'prosemirror-view'
import {
  ArrowDown, ArrowUpRight, Bug, Check, CheckCheck, ChevronUp, CircleAlert, LoaderCircle,
  LockKeyhole, MessageSquareText, RotateCcw,
} from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { chatFiles } from '../../../../shared/chat-content.mjs'
import { stamp } from '../../core/time'
import { storageKey } from '../../core/api'
import { useApp, type Issue, type Member } from '../../core/workspace'
import { Popup } from '../../ui/controls'
import { Priority, Status } from '../../ui/issue-fields'
import { Avatar, memberTitle } from '../../ui/people'
import { PresenceAvatar } from './presence'
import type { ChatMessage, ChatRoom, ThreadProps } from './chat-model'
import { MessageActions, type MessageTools } from './message-actions'
import { useMessageSelection } from './message-selection'
import { ForwardRecord } from './forward-record'
import { useMemberMenu } from './member-actions'
import { useFriends } from './friend-actions'
import { SenderRole } from './sender-role'
import { PageCard } from './page-card'
import { ShareCard } from './share-card'
import { ThreadBody } from './thread-body'
import { AssistCard } from './assist'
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
            <span className="truncate" title={people.get(id)?.login}>{room.cards?.[id] ?? people.get(id)?.name ?? '前成员'}</span>
          </div>)}
        </div>
      })}
    </div>}
  </Popup>
}

function Message({ message, room, people, item, file, recall, quote, locate, remove, mark, select, selecting, forwarded }: MessageTools & {
  message: ChatMessage; room: ChatRoom; people: Map<number, Member>; item?: Issue
  file: ThreadProps['file']; locate: (id: number) => void
  selecting: boolean; forwarded: ThreadProps['forwarded']
}) {
  const { user } = useApp()
  const { sender, created, reply, issue } = message
  const member = people.get(sender)
  const menu = useMemberMenu(room.kind !== 'direct' && room.members.includes(sender) ? member : undefined)
  const mine = sender === user.id
  const { profiles, viewProfile } = useFriends()
  const nickname = room.cards?.[sender] || profiles[sender]?.remark
  const open = !mine && member && room.members.includes(sender) ? () => viewProfile(sender) : undefined
  const name = nickname || member?.name || '前成员'
  const title = member ? memberTitle(member) : name
  if (message.recalled) return <div className="thread-notice" inert={selecting}>{mine ? '你' : name}撤回了一条消息
    <MessageActions message={message} remove={remove} select={select} />
  </div>
  return <div className="thread-message" data-mine={mine} inert={selecting}>
    {menu || open ? <button className="thread-member-avatar" {...menu?.trigger}
      aria-label={menu ? name + '的成员操作' : '查看' + name + '的主页'} title={open && '查看个人主页'}
      onClick={open ?? menu?.trigger.onClick}>
      <PresenceAvatar member={member} size={34} />
    </button> : <PresenceAvatar member={member} size={34} />}
    <div className="thread-copy">
      <div className="thread-meta">
        {(!mine || nickname) && (menu || open ? <button className="thread-member-name truncate"
          title={title} tabIndex={-1} {...menu?.trigger}
          aria-label={open && '打开' + name + '的个人主页'} onClick={open ?? menu?.trigger.onClick}>
          <strong>{name}</strong>
        </button> : <strong className="truncate" title={title}>{name}</strong>)}
        <SenderRole room={room} member={member} />
        <time title={stamp(created)} dateTime={new Date(created).toISOString()}>{hm.format(created)}</time>
        {mine && <Receipt message={message} room={room} people={people} />}
      </div>
      <div className="thread-line">
        <div className="thread-bubble">
          {reply && <button className="thread-quote" onClick={() => locate(reply.id)} title="查看原消息">
            <span className="truncate">{room.cards?.[reply.sender] || profiles[reply.sender]?.remark || people.get(reply.sender)?.name || '前成员'}：
              {reply.recalled ? '原消息已撤回' : reply.text || '[消息]'}</span>
          </button>}
          {message.file && <ThreadMedia id={message.id} file={message.file} fetchFile={file} />}
          {issue && <IssueLink id={issue} item={item} />}
          {message.page && <PageCard page={message.page} />}
          {message.card && <ShareCard card={message.card} />}
          {message.forward && <ForwardRecord id={message.id} preview={message.forward} forwarded={forwarded} file={file} />}
          {message.assist ? <AssistCard message={message} assist={message.assist} /> :
          <ThreadBody text={message.text} attachments={chatFiles(message)} markdown={message.markdown}
            highlight={mine ? '' : user.name} media={(item, compact) =>
              <ThreadMedia id={message.id} file={item} fetchFile={file} compact={compact} />} />}
        </div>
        <MessageActions message={message} quote={quote} remove={remove} mark={mark} select={select} recall={mine ? recall : undefined} />
      </div>
    </div>
    {menu?.popup}
  </div>
}

function useTimeline({ room, messages, focusId, locate, read, more }: ThreadProps, actor: number) {
  const { project } = useApp()
  const key = storageKey('sib.chat.position.' + actor + '.' + project.id + '.' + room.id)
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
    const box = viewport.current!
    // Save only on departure, before React detaches the rows. New arrivals can
    // change both the height and the first message of the latest page.
    function save() {
      if (!previous.current || !box.clientHeight) return
      try {
        if (pinned.current || focusId) return sessionStorage.removeItem(key)
        const top = box.getBoundingClientRect().top
        const anchor = Array.from(box.querySelectorAll<HTMLElement>('[data-message]'))
          .find(el => el.getBoundingClientRect().bottom > top)
        if (anchor) sessionStorage.setItem(key, JSON.stringify({
          id: Number(anchor.dataset.message), offset: anchor.getBoundingClientRect().top - top,
        }))
      } catch { /* Reading still works without session storage. */ }
    }
    window.addEventListener('pagehide', save)
    return () => {
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [key, focusId])

  useLayoutEffect(() => {
    const box = viewport.current
    if (!box || !last) return
    const before = previous.current
    // Anchor the previous first row when prepending a page, independently of
    // concurrent deliveries at the opposite edge of the timeline.
    if (!before && focusId) row(focusId)?.scrollIntoView({ block: 'center' })
    else if (!before) {
      let anchor
      try {
        anchor = JSON.parse(sessionStorage.getItem(key) ?? 'null')
        sessionStorage.removeItem(key)
      } catch { /* Open at the latest message. */ }
      if (Number.isSafeInteger(anchor?.id) && anchor.id > (room.clearedThrough ?? 0) && Number.isFinite(anchor.offset)) {
        const target = row(anchor.id)
        if (target) box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - anchor.offset
        else if (more && anchor.id < first) return locate(anchor.id)
        else bottom()
      } else bottom()
    } else if (last.id !== before.last && last.sender === actor) bottom()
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
  }, [first, last?.id, last?.sender, focusId, actor, read, key, locate, more, room.clearedThrough])
  return { viewport, highlight, center, bottom, away }
}

// Draft edits should not re-render the growing list of message bodies and receipts.
const Timeline = memo(function Timeline({ props, quote }: { props: ThreadProps; quote?: (id: number) => void }) {
  const { room, messages, loading, error, more, older, retry, recall, file, writable, focusId } = props
  const { user, members, issues } = useApp()
  const { viewport, highlight, center, bottom, away } = useTimeline(props, user.id)
  const selection = useMessageSelection(viewport, props)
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
    <div className="thread-history" ref={viewport} role="log" aria-label="聊天记录" aria-busy={loading}
      data-selecting={selection.active} {...selection.handlers}>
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
            <div className="thread-row" data-message={message.id} data-target={message.id === highlight && !selection.active}
              data-picked={selection.picked(message.id)}>
              {selection.checkbox(message.id, index)}
              <Message message={message} room={room} people={people} item={byId.get(message.issue ?? -1)}
                file={file} recall={writable ? recall : undefined} locate={center} remove={props.remove} mark={props.mark}
                selecting={selection.active} select={selection.select} forwarded={props.forwarded}
                quote={quote ? () => quote(message.id) : undefined} />
            </div>
          </div>
        })}
      </div>
      {selection.rectangle}
    </div>
    {away && <div className="thread-jump">
      <button className="btn" onClick={bottom}><ArrowDown size={15} />{room.unread ? room.unread + ' 条新消息' : '回到最新'}</button>
    </div>}
    {selection.toolbar}
  </>
})

export function Thread(props: ThreadProps) {
  const { room, send, writable, focusId, latest, messages } = props
  const { user, project } = useApp()
  const editor = useRef<EditorView>(null)
  const state = useThreadDraft(user.id, project.id, room.id)
  const { update, draft } = state
  useLayoutEffect(() => {
    if (!draft.busy && draft.replyTo && draft.replyTo <= (room.clearedThrough ?? 0)) update({ replyTo: undefined })
  }, [draft.busy, draft.replyTo, room.clearedThrough, update])
  const quote = useCallback((replyTo: number) => {
    update({ replyTo })
    editor.current?.focus()
  }, [update])
  const reply = draft.replyTo ? messages.find((message) => message.id === draft.replyTo) : undefined
  // A deleted quote should not block sending the rest of the draft. A quote
  // preceding the loaded page may still exist and must survive pagination.
  const missing = draft.replyTo && !reply && !focusId && !props.loading && !props.error &&
    (!props.more || messages[0]?.id <= draft.replyTo)
  useLayoutEffect(() => {
    if (missing && !draft.busy) update({ replyTo: undefined })
  }, [missing, draft.busy, update])
  return <div className="thread-pane">
    <Timeline props={props} quote={writable && !focusId && !draft.busy ? quote : undefined} />
    {focusId ? (
      <div className="thread-footer"><button className="link" onClick={latest}><ArrowDown size={16} />回到最新</button></div>
    ) : writable ? <ThreadComposer state={state} editor={editor} room={room} send={send} reply={reply} /> :
      <div className="thread-footer" role="status"><LockKeyhole size={15} />
        {room.silenced?.includes(user.id) ? '你已被禁言，暂时无法在本群发言' : '当前会话只读'}
      </div>}
  </div>
}
