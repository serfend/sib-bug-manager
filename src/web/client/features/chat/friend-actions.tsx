import { createContext, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, Clock3, UserRoundCheck, UserRoundMinus, UserRoundPlus, X } from 'lucide-react'
import type { FriendAction, Friendship } from '../../../../shared/chat-types'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import type { ChatState } from './use-chat'

type Operation = { member: Member; kind: FriendAction; token?: string }
const Context = createContext<{
  links: Map<number, Friendship>
  profiles: ChatState['profiles']
  viewProfile: (id: number) => void
  busy: boolean
  writable: boolean
  act: (operation: Operation) => void
} | null>(null)

const messages = {
  request: '好友申请已发送', accept: '已成为好友', decline: '已拒绝申请', cancel: '申请已撤回', remove: '已解除好友关系',
}

export function FriendProvider({ chat, writable, children, viewProfile }: {
  chat: ChatState; writable: boolean; children: ReactNode; viewProfile: (id: number) => void
}) {
  const { toast } = useApp()
  const [busy, wait] = useState(false)
  const [confirm, ask] = useState<Operation>()
  async function execute({ member, kind, token }: Operation) {
    if (busy) return
    wait(true)
    try {
      await chat.friend(member.id, kind, token)
      toast(messages[kind])
    } catch (e) {
      toast((e as Error).message)
    } finally {
      ask(undefined)
      wait(false)
    }
  }
  function act(op: Operation) {
    if (op.kind === 'remove') ask(op)
    else void execute(op)
  }
  const links = new Map(chat.friends.map(link => [link.member, link]))
  return <Context.Provider value={{ links, busy, writable, act, profiles: chat.profiles, viewProfile }}>
    {children}
    {confirm && createPortal(<Modal small title="解除好友关系" close={() => !busy && ask(undefined)} footer={<>
      <button className="btn" disabled={busy} onClick={() => ask(undefined)}>取消</button>
      <button className="btn danger" disabled={busy} onClick={() => execute(confirm)}>确认解除</button>
    </>}>
      <p style={{ overflowWrap: 'anywhere' }}>确定与“{confirm.member.name}”解除好友关系？双方将不再通过好友身份查看彼此的朋友圈，已有私聊和部门可见权限不受影响。</p>
    </Modal>, document.body)}
  </Context.Provider>
}

export function useFriends() {
  return useContext(Context)!
}

export function FriendActionButton({ member, row, dismiss }: {
  member: Member; row?: boolean; dismiss?: () => void
}) {
  const { links, act, busy, writable } = useFriends()
  const link = links.get(member.id)
  const run = (kind: FriendAction) => {
    dismiss?.()
    act({ kind, member, token: link?.token })
  }
  const name = member.name
  if (dismiss) {
    if (link && link.state !== 'incoming') return null
    return <button role="menuitem" className="menu-item" disabled={busy} onClick={() => run(link ? 'accept' : 'request')}>
      {link ? <><UserRoundCheck size={16} />接受好友申请</> : <><UserRoundPlus size={16} />添加好友</>}
    </button>
  }
  if (!link) return writable && <IconButton className="icon-btn friend-add" icon={UserRoundPlus} disabled={busy}
    name={row ? '添加' + name + '为好友' : '添加好友'} onClick={() => run('request')} />
  if (row && link.state === 'incoming') return <>
    <button className="btn primary" disabled={busy} aria-label={'接受' + name + '的好友申请'}
      onClick={() => run('accept')}>接受</button>
    <IconButton icon={X} disabled={busy} name={'拒绝' + name + '的好友申请'} onClick={() => run('decline')} />
  </>
  if (row && link.state === 'outgoing') return <button className="link" disabled={busy}
    aria-label={'撤回向' + name + '的好友申请'} onClick={() => run('cancel')}>撤回</button>
  const incoming = link.state === 'incoming'
  const accepted = link.state === 'accepted'
  const label = accepted ? '已是好友' : incoming ? '收到好友申请' : '已发送好友申请'
  return <Popup name={row ? name + '的好友设置' : label} tip={label} align="right" disabled={busy}
    className={'icon-btn friend-status ' + link.state}
    trigger={accepted ? <UserRoundCheck size={17} /> : incoming ? <UserRoundPlus size={17} /> : <Clock3 size={17} />}>
    {close => <>
      {incoming && <MenuItem onClick={() => { close(); run('accept') }}><Check size={16} />接受好友申请</MenuItem>}
      {accepted ? <MenuItem onClick={() => { close(); run('remove') }}><UserRoundMinus size={16} />解除好友关系</MenuItem> :
        <MenuItem onClick={() => { close(); run(incoming ? 'decline' : 'cancel') }}>
          <X size={16} />{incoming ? '拒绝申请' : '撤回申请'}
        </MenuItem>}
    </>}
  </Popup>
}
