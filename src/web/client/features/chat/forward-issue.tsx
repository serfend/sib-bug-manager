import { useEffect, useMemo, useState } from 'react'
import { Bug, Check, MessagesSquare, Search, Send } from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { useApp, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { chatApi } from './chat-api'
import type { ChatRoom } from './chat-model'
import { RoomAvatar, roomLabel } from './inbox'
import type { ContactProfiles, ForwardSource } from '../../../../shared/chat-types'
import { PageCard } from './page-card'
import { freshId } from './thread-draft'
import './chat.css'

// Details can belong to a different project than the page behind the drawer.
type ForwardProps = { close: () => void; onSent?: () => void } & (
  { issue: Issue; page?: never; record?: never } | { page: string; issue?: never; record?: never } |
  { record: ForwardSource; issue?: never; page?: never }
)

export default function ForwardToChat({ issue, page, record, close, onSent }: ForwardProps) {
  const { user, members, toast, project } = useApp()
  const projectId = issue?.project ?? project.id
  const api = useMemo(() => chatApi(projectId, user.id), [projectId, user.id])
  const [rooms, list] = useState<ChatRoom[]>()
  const [profiles, setProfiles] = useState<ContactProfiles>({})
  const [enabled, setEnabled] = useState(new Set<number>())
  const [selected, select] = useState<string | number>()
  const [query, search] = useState('')
  const [note, edit] = useState('')
  const [clientId, identify] = useState(freshId)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api.list(controller.signal).then(({ rooms, enabled, profiles }) => {
      if (controller.signal.aborted) return
      setProfiles(profiles ?? {})
      list(rooms.filter((room) => !room.silenced?.includes(user.id)))
      setEnabled(new Set(enabled ?? rooms.find((r) => r.kind === 'project')?.members))
    }).catch((reason) => {
      if (!controller.signal.aborted) report(reason.message)
    })
    return () => controller.abort()
  }, [api])

  const contacts = new Set(rooms?.flatMap((room) => room.kind === 'direct' ? room.members : []))
  const choices = [
    ...(rooms ?? []).map((room) => ({
      id: room.id, ...roomLabel(room, members, user.id, profiles), icon: <RoomAvatar room={room} size={30} />,
    })),
    ...members.filter((m) => m.id !== user.id && !contacts.has(m.id) && enabled.has(m.id)).map((m) => ({
        id: m.id, name: profiles[m.id]?.remark || m.name, original: m.name, login: m.login, phone: profiles[m.id]?.phone,
        icon: <Avatar member={m} size={30} />,
      })),
  ]
  const target = choices.find((item) => item.id === selected)
  const term = query.trim().toLowerCase()
  const matches = choices.filter((item) => item.name.toLowerCase().includes(term) ||
    item.original.toLowerCase().includes(term) || item.login?.toLowerCase().includes(term) || item.phone?.includes(term))
  async function send() {
    if (!target || busy) return
    wait(true)
    try {
      const room = typeof target.id === 'string' ? target.id : (await api.create([target.id])).id
      if (record) await api.forward(room, record, clientId, note)
      else await api.send(room, { clientId, text: note, issue: issue?.id, page, markdown: true })
      window.dispatchEvent(new CustomEvent('sib-chat', { detail: { project: projectId } }))
      toast('已发送至 ' + target.name)
      onSent?.()
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  return <Modal title={record ? '合并转发' : '发送到会话'} small close={() => { if (!busy) close() }} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary" disabled={busy || !target} onClick={send}>
      <Send size={15} />{busy ? '正在发送…' : '发送'}
    </button>
  </>}>
    <div className="chat-people-dialog">
      {record ? <div className="chat-forward-issue"><MessagesSquare size={17} />
        <strong>聊天记录</strong><span>{record.ids.length} 条消息</span>
      </div> : issue ? <div className="chat-forward-issue"><Bug size={16} />{issueKey(issue.id)}
        <strong className="truncate" title={issue.title}>{issue.title}</strong>
      </div> : <PageCard page={page} preview />}
      <label className="chat-inbox-search"><Search size={15} />
        <input aria-label="搜索会话或成员" placeholder="搜索会话或成员" value={query} disabled={busy}
          onChange={(e) => search(e.target.value)} />
      </label>
      <div className="chat-people-list">
        {matches.map(({ id, icon, name, login }) =>
          <button key={id} className="chat-person" aria-label={name} aria-pressed={selected === id} disabled={busy}
            onClick={() => { select(id); identify(freshId()); report('') }}>
            {icon}<span className="truncate">{name}</span>
            {login && <small className="truncate" title={login}>{login}</small>}
            {id === selected && <Check size={16} />}
          </button>)}
        {!matches.length && !error && <div className="empty">{rooms ? '没有匹配的会话或成员' : '正在加载…'}</div>}
      </div>
      <label className="field"><span className="truncate">发送至：{target?.name ?? '未选择'}</span>
        <input aria-label="附言" placeholder="附言（选填）" disabled={busy} maxLength={500} value={note}
          onChange={(e) => { edit(e.target.value); identify(freshId()); report('') }} />
      </label>
      {error && <div className="chat-invite-error" role="alert">{error}</div>}
    </div>
  </Modal>
}
