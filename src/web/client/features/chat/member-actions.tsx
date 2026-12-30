import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type MouseEvent, type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { AtSign, Copy, MessageCircle, MessagesSquare } from 'lucide-react'
import { useApp, type Member } from '../../core/workspace'
import { useLayer, usePopupPosition } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { copyChatText } from './clipboard'
import './member-actions.css'

type Actions = {
  direct?: (id: number) => void
  opening?: number
  history: (id: number) => void
  mention: (name?: string) => void
  pending?: string
}
const Context = createContext<Actions | null>(null)

export function useDirectChat(direct?: (id: number) => Promise<void>) {
  const { toast } = useApp()
  const [opening, setOpening] = useState<number>()
  async function start(id: number) {
    if (!direct || opening) return
    setOpening(id)
    try {
      await direct(id)
    } catch (error) {
      toast(error instanceof Error ? error.message : '发起私聊失败')
    } finally {
      setOpening(undefined)
    }
  }
  return { start, opening }
}

export function MemberActions({ active, direct, history, compose, children }: {
  active: boolean
  direct?: (id: number) => Promise<void>
  history: Actions['history']
  compose: () => void
  children: ReactNode
}) {
  const { start, opening } = useDirectChat(direct)
  const [pending, setPending] = useState<string>()
  function mention(name?: string) {
    setPending(name)
    if (name) compose()
  }
  return <Context.Provider value={active ? { direct: direct && start, opening, history, mention, pending } : null}>
    {children}
  </Context.Provider>
}

// The composer can mount only after leaving a historical result and returning to the latest messages.
export function useMemberMention(insert: (name: string) => void) {
  const actions = useContext(Context)
  useLayoutEffect(() => {
    if (!actions?.pending) return
    actions.mention()
    insert(actions.pending)
  }, [actions, insert])
}

type Anchor = { button: HTMLButtonElement; point?: { left: number; top: number } }

export function useMemberMenu(member?: Member) {
  const actions = useContext(Context)
  const { user } = useApp()
  const [anchor, show] = useState<Anchor>()
  if (!member || !actions) return
  const direct = member.id !== user.id ? actions.direct : undefined
  const trigger = {
    'aria-haspopup': 'menu' as const,
    'aria-expanded': !!anchor,
    onClick(event: MouseEvent<HTMLButtonElement>) {
      show(anchor ? undefined : { button: event.currentTarget })
    },
    onContextMenu(event: MouseEvent<HTMLButtonElement>) {
      event.preventDefault()
      const { clientX: left, clientY: top } = event
      show({ button: event.currentTarget, point: left || top ? { left, top } : undefined })
    },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      event.preventDefault()
      show({ button: event.currentTarget })
    },
  }
  return {
    trigger, direct, opening: actions.opening,
    popup: anchor && <MemberMenu key={anchor.point && anchor.point.left + ':' + anchor.point.top}
      member={member} anchor={anchor} actions={{ ...actions, direct }} close={() => show(undefined)} />,
  }
}

function MemberMenu({ member, anchor, actions, close }: {
  member: Member; anchor: Anchor; actions: Actions; close: () => void
}) {
  const { user, toast } = useApp()
  const panel = useRef<HTMLDivElement>(null)
  const button = useRef(anchor.button)
  const cursor = useRef<HTMLSpanElement>(null)
  const { point } = anchor
  useLayer(panel, true, close, button)
  const style = usePopupPosition(point ? cursor : button, panel, true, 204)
  useEffect(() => {
    function scroll(event: Event) {
      if (event.target instanceof Element && event.target.contains(button.current)) close()
    }
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [close])

  const { direct, opening, mention, history } = actions
  return createPortal(<>
    {point && <span ref={cursor} aria-hidden="true" style={{ position: 'fixed', ...point }} />}
    <div ref={panel} className="popup chat-member-menu" style={style} role="menu" aria-label={member.name + '的成员操作'}
      onContextMenu={(e) => e.preventDefault()}>
      <div className="chat-member-identity">
        <Avatar member={member} size={34} title="" />
        <div className="grow">
          <strong className="truncate" title={member.name}>{member.name}</strong>
          <small className="truncate">{member.roleName ?? member.role} · #{member.id}</small>
        </div>
        {user.id === member.id && <small>我</small>}
      </div>
      {direct && <>
        <button role="menuitem" className="menu-item" onClick={() => { close(); mention(member.name) }}>
          <AtSign size={16} />提及成员
        </button>
        <button role="menuitem" className="menu-item" disabled={!!opening} onClick={() => { close(); direct(member.id) }}>
          <MessageCircle size={16} />发起私聊
        </button>
      </>}
      <button role="menuitem" className="menu-item" onClick={() => { close(); history(member.id) }}>
        <MessagesSquare size={16} />查看群内发言
      </button>
      <button role="menuitem" className="menu-item" onClick={() => {
        close()
        void copyChatText(member.name).then(() => toast('已复制姓名'), () => toast('无法写入剪贴板，请手动复制'))
      }}>
        <Copy size={16} />复制姓名
      </button>
    </div>
  </>, document.body)
}
