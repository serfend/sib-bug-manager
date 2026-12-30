import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronRight, CircleCheck, Clock3, LoaderCircle, MonitorUp, MonitorCog, MousePointer2, Send, ShieldCheck,
} from 'lucide-react'
import type { Assistance, AssistCommand, ChatMessage, ChatRoom, MessageChange } from '../../../../shared/chat-types'
import { canChat } from '../../../../shared/permissions.mjs'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { MemberPicker } from '../../ui/member-picker'
import { Avatar, memberCaption } from '../../ui/people'
import type { ChatState } from './use-chat'
import { freshId } from './thread-draft'
import { AssistSession } from './assist-session'
import { pickDisplay, stopStream } from './assist-link'
import './assist.css'

type Call = { id: number; stream?: MediaStream }
type Controls = {
  enabled: boolean
  open: () => void
  call?: Call
  join: (call: Call) => void
  change: (id: number, command: AssistCommand) => Promise<void>
}
const Context = createContext<Controls | null>(null)
const canView = typeof RTCPeerConnection !== 'undefined'
const canShare = canView && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
const unsupported = window.isSecureContext ? '此设备不支持共享屏幕，请在电脑上操作' : '共享屏幕需要使用 HTTPS 或桌面端'

export function AssistProvider({ chat, room, enabled, messages, select, apply, children }: {
  chat: ChatState; room: ChatRoom; enabled: boolean; messages: ChatMessage[]; select: (id: string) => void
  apply: (changes: MessageChange[]) => void; children: ReactNode
}) {
  const { api, refresh } = chat
  const [dialog, show] = useState(false)
  const [call, join] = useState<Call>()
  const [waiting, wait] = useState<number>()
  const id = room.id
  const current = call || waiting ? messages.find(m => m.id === (call?.id ?? waiting))?.assist : undefined
  const change = useCallback(async (message: number, command: AssistCommand) => {
    try { apply([await api.assist(id, message, command)]) } finally { refresh() }
  }, [api, id, apply, refresh])
  const leave = useCallback(() => join(undefined), [])

  useEffect(() => {
    // Only the tab that requested to view may join on acceptance, never a
    // history load, another login or a page refresh.
    if (waiting && current?.state === 'accepted' && enabled) {
      join({ id: waiting })
      wait(undefined)
    }
    if (!enabled) { wait(undefined); show(false) }
    if (call && (!enabled || !current || !['accepted', 'live'].includes(current.state))) leave()
  }, [waiting, current, enabled, call, leave])

  async function invite(peer: number, share: boolean, clientId: string) {
    const target = room.kind === 'direct' ? room : await api.create([peer])
    const message = await api.inviteAssist(target.id, share, clientId)
    if (target.id !== id) select(target.id)
    else if (!share) wait(message.id)
    chat.upsert({ ...target, last: message })
    refresh()
    show(false)
  }
  return <Context.Provider value={{ enabled, call, change, join, open: () => show(true) }}>
    {dialog && enabled && <InviteDialog room={room} chat={chat} invite={invite} close={() => show(false)} />}
    {call && enabled && <AssistSession key={call.id} api={api} room={id} id={call.id} stream={call.stream}
      change={change} leave={leave} />}
    {children}
  </Context.Provider>
}

export function AssistButton({ busy, close }: { busy?: boolean; close?: () => void }) {
  const { open, call } = useContext(Context)!
  return close ? <button type="button" data-tool="assist" disabled={!!call} onClick={() => { close(); open() }}>
    <span><MonitorCog size={20} /></span>远程协助<ChevronRight size={16} />
  </button> : <IconButton icon={MonitorCog} name="发起远程协助" disabled={busy || !!call} onClick={open} />
}

function InviteDialog({ room, chat, invite, close }: {
  room: ChatRoom; chat: ChatState; invite: (peer: number, share: boolean, clientId: string) => Promise<void>; close: () => void
}) {
  const { members, user, project } = useApp()
  const direct = room.kind === 'direct'
  const options = members.filter(m => m.id !== user.id && room.members.includes(m.id) && !chat.profiles[m.id]?.blocked &&
    canChat(m, project.id))
  const [member, choose] = useState(0)
  const target = direct ? options[0] : options.find(m => m.id === member)
  const [share, select] = useState(canShare)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [key] = useState(freshId)
  async function send(peer: Member) {
    wait(true)
    report('')
    try { await invite(peer.id, share, key) }
    catch (e) { report((e as Error).message); wait(false) }
  }
  return createPortal(<Modal small title="发起远程协助" close={() => !busy && close()} footer={<>
    <small className="assist-valid grow"><Clock3 size={14} />5 分钟内有效</small>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary" disabled={!target || busy || !canView} onClick={() => target && send(target)}>
      {busy ? <LoaderCircle size={15} className="thread-spinner" /> : <Send size={15} />}发送邀请
    </button>
  </>}>
    <div className="assist-invite">
      {direct && target ? <div className="assist-person">
        <Avatar member={target} size={36} />
        <div className="grow"><strong className="truncate">{target.name}</strong>
          <small className="truncate" title={target.login}>{memberCaption(target)}</small></div>
      </div> : !direct && !!options.length && <div className="field">协助对象
        <MemberPicker name="协助对象" options={options} value={member} onChange={choose} disabled={busy}
          unavailable="选择一位群成员" showRole />
        <small>邀请仅发送到双方私聊</small>
      </div>}
      <div className="assist-modes" role="group" aria-label="协助方式">
        {[true, false].map(mine => {
          const Icon = mine ? MonitorUp : MousePointer2
          return <button key={String(mine)} aria-pressed={share === mine} disabled={busy || (mine && !canShare) || !canView}
            onClick={() => { select(mine); report('') }}>
            <span className="assist-symbol"><Icon size={21} /></span>
            <span className="grow"><strong>{mine ? '邀请对方协助我' : '我来协助对方'}</strong>
              <small>{mine ? canShare ? '我选择共享画面，对方查看并标注' : unsupported : '对方选择共享画面，我查看并标注'}</small>
            </span>
            {share === mine && <CircleCheck size={18} />}
          </button>
        })}
      </div>
      <div className="assist-privacy"><ShieldCheck size={16} />双方同意后才可共享。仅传输画面，不开放键鼠控制。</div>
      {(!options.length || !canView || error) && <div role="alert" className="chat-invite-error">
        {error || (!canView ? '当前环境不支持远程协助，请使用新版桌面端或浏览器' :
          direct ? '对方暂时无法参与远程协助' : '群内暂无可邀请的成员')}
      </div>}
    </div>
  </Modal>, document.body)
}

const labels = {
  pending: '等待回应', accepted: '已接受', live: '协助中', ended: '已结束',
  declined: '已拒绝', cancelled: '已取消', expired: '已过期',
}

export function AssistCard({ message, assist }: { message: ChatMessage; assist: Assistance }) {
  const { enabled, change, call, join } = useContext(Context)!
  const { user, toast } = useApp()
  const mine = user.id === message.sender
  const sharing = user.id === assist.sharer
  const id = message.id
  const [busy, wait] = useState(false)
  const [now, tick] = useState(Date.now)
  const remaining = Math.ceil((assist.expires - now) / 1000)
  const pending = assist.state === 'pending'
  const accepted = assist.state === 'accepted'
  const active = (pending || accepted || assist.state === 'live') && remaining > 0
  const valid = useRef(false)
  useEffect(() => {
    valid.current = enabled && active
    const timer = active && (pending || accepted) ? setInterval(() => tick(Date.now()), 1000) : undefined
    return () => { clearInterval(timer); valid.current = false }
  }, [active, enabled, pending, accepted])
  async function act(command: AssistCommand | 'join') {
    wait(true)
    try {
      if (command === 'join') {
        const stream = sharing ? await pickDisplay() : undefined
        if (!valid.current) return stopStream(stream)
        join({ id, stream })
      } else {
        await change(id, command)
        if (command === 'accept' && !sharing && valid.current) join({ id })
      }
    } catch (error) {
      toast(error instanceof DOMException ? '未共享画面，可重新选择或结束协助' : (error as Error).message)
    } finally { wait(false) }
  }
  const unavailable = sharing ? !canShare : !canView
  const state = active ? assist.state : pending ? 'expired' : accepted || assist.state === 'live' ? 'ended' : assist.state
  const description = sharing ? mine ? '你邀请对方查看你的屏幕' : '对方请求查看你的屏幕'
    : mine ? '你请求查看对方的屏幕' : '对方邀请你查看共享画面'
  return <section className="assist-card" data-state={state} aria-label="远程协助邀请">
    <div className="assist-summary">
      <span className="assist-symbol"><MonitorCog size={21} /></span>
      <div className="grow"><strong>远程协助</strong><small>{description}</small></div>
    </div>
    <div className="assist-status">
      {active && pending && <Clock3 size={14} />}{labels[state]}
      {active && pending && <time>{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</time>}
      {active && enabled && pending && mine &&
        <button className="link" disabled={busy} onClick={() => act('cancel')}>取消邀请</button>}
    </div>
    {active && enabled && !call && !(pending && mine) && <>
      {unavailable && <small>{sharing ? unsupported : '此设备无法查看共享画面'}</small>}
      {pending && sharing && canShare && <small>接受后由你选择画面，对方不能控制设备。</small>}
      <div className="assist-actions">
        <button className="btn" disabled={busy} onClick={() => act(pending ? 'decline' : 'end')}>
          {pending ? '拒绝' : '结束协助'}
        </button>
        {(pending || accepted) && <button className="btn primary" disabled={busy || unavailable}
          onClick={() => act(pending ? 'accept' : 'join')}>
          {pending ? '接受邀请' : sharing ? '选择共享画面' : '查看共享'}
        </button>}
      </div>
    </>}
  </section>
}
