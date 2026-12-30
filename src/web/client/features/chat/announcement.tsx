import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check, CheckCheck, ChevronDown, ChevronRight, CircleCheck, Eye, Megaphone, Pencil, Send, Trash2, UsersRound,
} from 'lucide-react'
import { announcementLimits, groupManager, pendingAnnouncement } from '../../../../shared/chat-members.mjs'
import type { Announcement, AnnouncementChange, AnnouncementContent, ChatRoom } from '../../../../shared/chat-types'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { Avatar, memberTitle } from '../../ui/people'
import { announcementSummary } from './chat-model'
import { SenderRole } from './sender-role'
import { ThreadBody } from './thread-body'
import './announcement.css'

export function AnnouncementBar({ room, open }: { room: ChatRoom; open: () => void }) {
  const { user } = useApp()
  const notice = room.announcement
  if (!notice) return null
  const pending = pendingAnnouncement(room, user.id)
  return <button className="announcement-bar" data-pending={pending} onClick={open}
    aria-label="查看群公告" aria-description={announcementSummary(notice)}>
    <Megaphone size={17} /><strong>群公告</strong>
    <span className="grow truncate">{announcementSummary(notice)}</span>
    <small>{pending ? '待确认' : groupManager(room, user) ?
      <><CheckCheck size={15} />{notice.confirmed.length}/{room.members.length} 已确认</> :
      <><Check size={14} />已确认</>}</small>
    <ChevronRight size={16} />
  </button>
}

function Receipts({ room, notice }: { room: ChatRoom; notice: Announcement }) {
  const { members } = useApp()
  const [showConfirmed, filter] = useState(false)
  const confirmed = new Set(notice.confirmed)
  const total = room.members.length
  const people = members.filter(m => room.members.includes(m.id) && confirmed.has(m.id) === showConfirmed)
  return <details className="announcement-receipts">
    <summary>
      <CheckCheck size={17} />
      <strong>{confirmed.size}/{total} 人已确认</strong>
      <progress className="grow" value={confirmed.size} max={total} aria-label="公告确认进度" />
      <ChevronDown size={16} />
    </summary>
    <div className="announcement-filters">
      <button aria-pressed={!showConfirmed} onClick={() => filter(false)}>未确认 {total - confirmed.size}</button>
      <button aria-pressed={showConfirmed} onClick={() => filter(true)}>已确认 {confirmed.size}</button>
    </div>
    <div className="announcement-people">
      {people.map(m => <span className="person" key={m.id} title={memberTitle(m)}>
        <Avatar member={m} size={25} /><span className="truncate">{room.cards?.[m.id] || m.name}</span>
      </span>)}
      {!people.length && <small>{showConfirmed ? '暂无确认' : '全员已确认'}</small>}
    </div>
  </details>
}

function Article({ title, text }: AnnouncementContent) {
  return <article className="announcement-article">
    {title && <h3>{title}</h3>}
    <ThreadBody text={text} markdown media={() => null} />
  </article>
}

function Published({ room, notice, manager }: { room: ChatRoom; notice: Announcement; manager: boolean }) {
  const { members, user } = useApp()
  const author = members.find(m => m.id === notice.author)
  return <>
    <div className="announcement-byline">
      <Avatar member={author} size={35} />
      <div className="grow">
        <div><strong className="truncate" title={author && memberTitle(author)}>{room.cards?.[notice.author] || author?.name || '前成员'}</strong>
          {author?.login && <small className="truncate" title={author.login}>{author.login}</small>}
          <SenderRole room={room} member={author} /></div>
        <small>{stamp(notice.created)} 发布</small>
      </div>
      {!pendingAnnouncement(room, user.id) && <span><CircleCheck size={15} />已确认</span>}
    </div>
    <Article title={notice.title} text={notice.text} />
    {manager && <Receipts key={notice.id} room={room} notice={notice} />}
  </>
}

type Draft = AnnouncementContent & { id: string | null }
function draftFor(notice?: Announcement): Draft {
  return { title: notice?.title ?? '', text: notice?.text ?? '', id: notice?.id ?? null }
}

export function AnnouncementDialog({ room, writable, close, save }: {
  room: ChatRoom; writable: boolean; close: () => void; save: (change: AnnouncementChange) => Promise<void>
}) {
  const { user, toast } = useApp()
  const notice = room.announcement
  const manager = groupManager(room, user)
  const canEdit = manager && writable
  const [draft, edit] = useState<Draft | undefined>(() => !notice && canEdit ? draftFor() : undefined)
  const [preview, showPreview] = useState(false)
  const [withdrawing, withdraw] = useState<string>()
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const pending = pendingAnnouncement(room, user.id)
  const stale = draft && draft.id !== (notice?.id ?? null)
  const unchanged = draft && draft.title.trim() === notice?.title && draft.text.trim() === notice?.text
  const removing = !!notice && withdrawing === notice.id && canEdit
  function reset() {
    edit(undefined)
    showPreview(false)
    withdraw(undefined)
    report('')
  }
  async function submit(change: AnnouncementChange) {
    if (busy) return
    wait(true)
    report('')
    try {
      await save(change)
      toast(change.kind === 'confirm' ? '已确认群公告' : change.kind === 'withdraw' ? '群公告已撤下' :
        change.id ? '群公告已更新' : '群公告已发布')
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  const heading = removing ? '撤下群公告' : draft ? (draft.id ? '编辑群公告' : '发布群公告') : '群公告'
  const title = <span className="announcement-heading"><Megaphone size={20} />{heading}
    <small className="truncate" title={room.name}>{room.name}</small></span>
  const footer = draft ? <>
    <button className="btn" disabled={busy} onClick={notice ? reset : close}>取消</button>
    <button className="btn primary" disabled={busy || !canEdit || !!stale || unchanged || !draft.text.trim()}
      onClick={() => submit({ kind: 'publish', ...draft })}>
      <Send size={15} />{busy ? '发布中…' : draft.id ? '发布更新' : '发布公告'}
    </button>
  </> : removing ? <>
    <button className="btn" disabled={busy} onClick={reset}>取消</button>
    <button className="btn danger" disabled={busy} onClick={() => submit({ kind: 'withdraw', id: notice.id })}>确认撤下</button>
  </> : <>
    {canEdit && notice && <button className="announcement-withdraw" disabled={busy}
      onClick={() => withdraw(notice.id)}><Trash2 size={15} />撤下公告</button>}
    {canEdit && <button className={notice ? 'btn' : 'btn primary'} disabled={busy} onClick={() => edit(draftFor(notice))}>
      <Pencil size={15} />{notice ? '编辑公告' : '发布公告'}</button>}
    {notice && pending ? <button className="btn primary" disabled={busy}
      onClick={() => submit({ kind: 'confirm', id: notice.id })}><Check size={16} />确认已读</button> :
      !canEdit && <button className="btn" onClick={close}>知道了</button>}
  </>
  return createPortal(<Modal title={title} small={removing || (!notice && !draft)} close={() => !busy && close()} footer={footer}>
    {draft ? <>
      <div className="announcement-scope">
        <UsersRound size={16} /><span className="grow">全体成员 · {room.members.length} 人</span>
        <button className="link" disabled={busy || (!preview && !draft.text.trim())} onClick={() => showPreview(!preview)}>
          {preview ? <><Pencil size={15} />继续编辑</> : <><Eye size={16} />预览</>}
        </button>
      </div>
      {preview ? <Article title={draft.title.trim()} text={draft.text.trim()} /> :
        <div className="announcement-editor">
          <input aria-label="公告标题" placeholder="公告标题（选填）" autoFocus maxLength={announcementLimits.title}
            value={draft.title} disabled={busy} onChange={e => { edit({ ...draft, title: e.target.value }); report('') }} />
          <textarea aria-label="公告内容" placeholder="填写公告内容…" maxLength={announcementLimits.text}
            value={draft.text} disabled={busy} onChange={e => { edit({ ...draft, text: e.target.value }); report('') }} />
          <small>{draft.text.length}/{announcementLimits.text}</small>
        </div>}
      {stale ? <div className="announcement-conflict" role="alert">
        群公告已{notice ? '更新' : '撤下'}，当前草稿未发布。
        <button className="link" onClick={reset}>放弃草稿并查看</button>
      </div> : !canEdit ? <div className="chat-invite-error" role="alert">你已无权发布群公告</div> :
        draft.id && <small className="announcement-hint">更新后，其他成员需重新确认。</small>}
    </> : removing ? <>
      <strong className="truncate">{announcementSummary(notice)}</strong>
      <p>撤下后，群成员将不再看到这条公告，确认记录也会清除。此操作无法撤销。</p>
    </> : notice ? <Published room={room} notice={notice} manager={manager} /> :
      <div className="empty"><Megaphone />暂时没有群公告</div>}
    {error && !stale && <div className="chat-invite-error" role="alert">{error}</div>}
  </Modal>, document.body)
}
