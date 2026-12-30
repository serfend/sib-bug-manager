import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bug, Check, Search, Send } from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { useApp, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { chatApi } from './chat-api'
import type { ChatRoom } from './chat-model'
import { RoomAvatar, roomName } from './inbox'
import { freshId } from './thread-draft'
import './chat.css'

// Details can belong to a different project than the page behind the drawer.
export default function ForwardIssue({ issue, close }: { issue: Issue; close: () => void }) {
  const { user, members, toast } = useApp()
  const api = useMemo(() => chatApi(issue.project, user.id), [issue.project, user.id])
  const [rooms, list] = useState<ChatRoom[]>()
  const [selected, select] = useState<string | number>()
  const [query, search] = useState('')
  const [note, edit] = useState('')
  const [clientId, identify] = useState(freshId)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api.list(controller.signal).then(({ rooms }) => list(rooms)).catch((reason) => {
      if (!controller.signal.aborted) report(reason.message)
    })
    return () => controller.abort()
  }, [api])

  const contacts = new Set(rooms?.flatMap((room) => room.kind === 'direct' ? room.members : []))
  const enabled = new Set(rooms?.find((room) => room.kind === 'project')?.members)
  const choices = [
    ...(rooms ?? []).map((room) => ({
      id: room.id, name: roomName(room, members, user.id), icon: <RoomAvatar room={room} size={30} />,
    })),
    ...members.filter((m) => m.id !== user.id && !contacts.has(m.id) && enabled.has(m.id)).map((m) => ({
        id: m.id, name: m.name, icon: <Avatar member={m} size={30} />,
      })),
  ]
  const target = choices.find((item) => item.id === selected)
  const matches = choices.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase()))
  async function send() {
    if (!target || busy) return
    wait(true)
    try {
      const room = typeof target.id === 'string' ? target.id : (await api.create([target.id])).id
      await api.send(room, { clientId, text: note, issue: issue.id })
      window.dispatchEvent(new CustomEvent('sib-chat', { detail: { project: issue.project } }))
      toast('已发送至 ' + target.name)
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  return createPortal(<Modal title="发送到会话" small close={() => { if (!busy) close() }} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary" disabled={busy || !target} onClick={send}>
      <Send size={15} />{busy ? '正在发送…' : '发送'}
    </button>
  </>}>
    <div className="chat-people-dialog">
      <div className="chat-forward-issue"><Bug size={16} />{issueKey(issue.id)}
        <strong className="truncate" title={issue.title}>{issue.title}</strong>
      </div>
      <label className="chat-inbox-search"><Search size={15} />
        <input aria-label="搜索会话或成员" placeholder="搜索会话或成员" value={query} disabled={busy}
          onChange={(e) => search(e.target.value)} />
      </label>
      <div className="chat-people-list">
        {matches.map(({ id, icon, name }) =>
          <button key={id} className="chat-person" aria-label={name} aria-pressed={selected === id} disabled={busy}
            onClick={() => { select(id); identify(freshId()); report('') }}>
            {icon}<span className="truncate">{name}</span>{id === selected && <Check size={16} />}
          </button>)}
        {!matches.length && !error && <div className="empty">{rooms ? '没有匹配的会话或成员' : '正在加载…'}</div>}
      </div>
      <label className="field"><span className="truncate">发送至：{target?.name ?? '未选择'}</span>
        <input aria-label="附言" placeholder="附言（选填）" disabled={busy} maxLength={500} value={note}
          onChange={(e) => { edit(e.target.value); identify(freshId()); report('') }} />
      </label>
      {error && <div className="chat-invite-error" role="alert">{error}</div>}
    </div>
  </Modal>, document.body)
}
