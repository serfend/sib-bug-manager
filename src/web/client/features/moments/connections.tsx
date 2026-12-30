import { useState } from 'react'
import { CheckCheck, ChevronRight, Heart, MessageCircle, MessagesSquare, Reply, Search, UsersRound } from 'lucide-react'
import { useSubmission } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { Avatar, memberTitle } from '../../ui/people'
import { momentApi, type MomentNotice, type MomentPage } from './api'
import { momentTime } from './post'
import type { MomentInbox } from './use-inbox'

const actions = {
  like: [Heart, '赞了你'],
  comment: [MessageCircle, '评论了你'],
  reply: [Reply, '回复了你'],
} as const

function Notice({ item, open }: { item: MomentNotice; open: () => void }) {
  const member = useApp().directory.find((m) => m.id === item.actor)
  const [Icon, label] = actions[item.kind]
  return <button type="button" className="moment-notice" onClick={open} data-unread={!item.seen}>
    <Avatar member={member} size={34} />
    <span className="grow">
      <span className="moment-sender">
        <strong className="truncate" title={member?.login}>{member?.name ?? '前成员'}</strong>
        <Icon size={13} data-kind={item.kind} />{label}
        <time title={stamp(item.created)}>{momentTime(item.created)}</time>
      </span>
      <span className="moment-excerpt truncate">{item.text || item.excerpt}</span>
      {item.text && <span className="moment-source truncate">{item.excerpt}</span>}
    </span>
  </button>
}

export function Connections({ inbox, onAuthor, onPost }: {
  inbox: MomentInbox; onAuthor: (id: number) => void; onPost: (id: number) => void
}) {
  const { user, directory, toast } = useApp()
  const [view, setView] = useState<'people' | 'inbox'>()
  const [query, search] = useState('')
  const [older, append] = useState<MomentPage<MomentNotice> & { before: number }>()
  const [busy, run] = useSubmission()
  const people = directory.filter((m) => m.id !== user.id)
  const term = query.trim().toLowerCase()
  const matching = people.filter(m => memberTitle(m).toLowerCase().includes(term))
  const { page, error, refresh, read } = inbox
  const unread = page?.unread ?? 0
  const latest = page?.items[0]?.id
  // New arrivals can shift the boundary between the live preview and older pages.
  const before = page?.items.at(-1)?.id
  const extra = older?.before === before ? older : undefined
  const items = [...page?.items ?? [], ...extra?.items ?? []]
  function close() {
    setView(undefined)
    search('')
    append(undefined)
  }
  function loadMore() {
    if (!before) return
    void run(async () => {
      try {
        const data = await momentApi(user.id).notices(20, items.at(-1)?.id)
        append({ ...data, before, items: [...extra?.items ?? [], ...data.items] })
      } catch (e) { toast((e as Error).message) }
    })
  }
  function markRead() {
    if (!latest) return
    void run(async () => {
      try {
        await read({ through: latest })
        append(old => old && { ...old, items: old.items.map(n => ({ ...n, seen: true })) })
      } catch (e) { toast((e as Error).message) }
    })
  }
  function notices(rows: MomentNotice[]) {
    if (error) return <div className="moment-placeholder" role="alert">{error}
      <button className="link" onClick={refresh}>重新加载</button></div>
    if (!page) return <div className="moment-placeholder" role="status">正在加载…</div>
    if (!rows.length) return <div className="moment-placeholder"><MessagesSquare size={24} />暂无互动消息</div>
    return rows.map(item => <Notice key={item.id} item={item} open={() => {
      close()
      if (!item.seen) void read({ id: item.id }).catch(e => toast(e.message))
      onPost(item.post)
    }} />)
  }
  function members(list: typeof people) {
    return <div className="moment-people">
      {list.map(m => <button type="button" key={m.id} title={memberTitle(m)} aria-label={m.name} onClick={() => {
        close()
        onAuthor(m.id)
      }}>
        <Avatar member={m} size={38} />
        <span className="truncate">{m.name}</span>
        {m.login && <small className="truncate">{m.login}</small>}
      </button>)}
    </div>
  }
  const badge = unread > 0 && <span className="moment-badge">{unread > 99 ? '99+' : unread}</span>
  return <>
    <div className="moment-connections">
      <section>
        <div className="moment-section-title">
          <h2>互动消息</h2>{badge}
          <span className="grow" />
          {unread > 0 && <IconButton icon={CheckCheck} name="全部已读" onClick={markRead} disabled={busy} />}
          <button className="moment-all" aria-label="全部互动消息" onClick={() => setView('inbox')}>全部<ChevronRight size={14} /></button>
        </div>
        {notices(page?.items.slice(0, 4) ?? [])}
      </section>
      {!!people.length && <section>
        <div className="moment-section-title">
          <h2>成员动态</h2><span className="grow" />
          <button className="moment-all" aria-label="全部成员" onClick={() => setView('people')}>全部<ChevronRight size={14} /></button>
        </div>
        {members(people.slice(0, 8))}
      </section>}
    </div>
    <div className="moment-compact">
      <IconButton name="互动消息" icon={MessagesSquare} onClick={() => setView('inbox')}>{badge}</IconButton>
      {!!people.length && <IconButton name="成员动态" icon={UsersRound} onClick={() => setView('people')} />}
    </div>
    {view === 'people' && <Modal title="成员动态" close={close} small>
      <label className="moment-search">
        <Search size={15} />
        <input type="search" aria-label="搜索成员" placeholder="搜索姓名、账号或邮箱" value={query}
          onChange={e => search(e.target.value)} />
      </label>
      {members(matching)}
      {!matching.length && <div className="moment-placeholder">没有匹配的成员</div>}
    </Modal>}
    {view === 'inbox' && <Modal title="互动消息" close={close} small
      footer={unread > 0 && <button className="link" onClick={markRead} disabled={busy}>
        <CheckCheck size={16} />全部已读</button>}>
      <div className="moment-inbox">
        {notices(items)}
        {(extra ?? page)?.more && <button className="moment-load" disabled={busy} onClick={loadMore}>加载更多</button>}
      </div>
    </Modal>}
  </>
}
