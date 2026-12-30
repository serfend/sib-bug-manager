import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronsDown, GripVertical, Maximize2, MessagesSquare, Minimize2, PanelRightClose, PanelRightOpen, RotateCcw } from 'lucide-react'
import { storageKey } from '../../core/api'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { edges, useWindowBounds } from './window-bounds'
import './chat-window.css'

type Mode = 'page' | 'floating' | 'recent' | 'minimized' | 'recent-minimized'
const isMini = (mode: Mode) => mode === 'minimized' || mode === 'recent-minimized'

export function useChatWindow(actor: number) {
  const key = storageKey('sib.chat.window.' + actor)
  const title = useRef<HTMLDivElement>(null)
  const avatar = useRef<HTMLButtonElement>(null)
  const [mode, setMode] = useState<Mode>(() => {
    try {
      const saved = localStorage.getItem(key)
      if (saved === 'floating' || saved === 'recent' || saved === 'minimized' || saved === 'recent-minimized') return saved
    } catch { /* Default to the page. */ }
    return 'page'
  })
  function change(value: Mode) {
    setMode(value)
    try { localStorage.setItem(key, value) } catch { /* Keep the in-memory preference. */ }
    if (value !== 'page') requestAnimationFrame(() => {
      const target = isMini(value) ? avatar : title
      target.current?.focus({ preventScroll: true })
    })
  }
  const recent = mode === 'recent' || mode === 'recent-minimized'
  return {
    enabled: mode !== 'page', minimized: isMini(mode), recent, key, title, avatar,
    setEnabled: (enabled: boolean) => change(enabled ? 'floating' : 'page'),
    minimize: () => change(recent ? 'recent-minimized' : 'minimized'),
    restore: () => change(recent ? 'recent' : 'floating'),
    collapse: () => change('recent'),
    open: () => change('floating'),
  }
}

export function ChatWindow({ state, unread, children }: {
  state: ReturnType<typeof useChatWindow>
  unread: number
  children: (narrow: boolean) => ReactNode
}) {
  const { project, user } = useApp()
  const { minimized, recent, minimize, open, collapse } = state
  const { bounds, drag, maximized, toggle, reset } = useWindowBounds(state.key, minimized ? 'dock' : recent ? 'recent' : 'bounds')
  // Don't re-render the conversation for every pointer move.
  const narrow = recent || bounds.width <= 730
  const content = useMemo(() => !minimized && children(narrow), [children, minimized, narrow])
  const badge = (unread > 0 || minimized) && <span className="chat-window-badge" data-empty={!unread} aria-label={unread + ' 条未读消息'}>
    {unread > 99 ? '99+' : unread}
  </span>
  return <section className="chat-window" aria-label="即时沟通悬浮窗" style={bounds}
    data-minimized={minimized} data-recent={recent} data-maximized={maximized}>
    {minimized ? <button ref={state.avatar} className="chat-window-restore" aria-label="展开即时沟通"
      aria-description={unread + ' 条未读消息'} title={(recent ? '最近会话' : '即时沟通') + ' · ' + project.name}
      {...drag('move', state.restore)}>
      <Avatar member={user} size={48} title="" />{badge}
    </button> : <>
      <div className="chat-window-bar">
        <div ref={state.title} className="chat-window-drag" tabIndex={0} role="group" aria-label="移动即时沟通悬浮窗"
          {...drag('move')} onDoubleClick={recent ? open : toggle}>
          <GripVertical size={16} className="chat-window-grip" /><MessagesSquare size={18} />
          <strong>{recent ? '最近会话' : '即时沟通'}</strong>{badge}
          <span className="truncate" title={project.name}>{project.name}</span>
        </div>
        <IconButton name="重置位置和大小" icon={RotateCcw} onClick={reset} />
        <IconButton name={recent ? '展开聊天框' : '收起聊天框'} icon={recent ? PanelRightOpen : PanelRightClose}
          title={recent ? '展开聊天框' : '收起聊天框，只看最近会话'} onClick={recent ? open : collapse} />
        {!recent && <IconButton name={maximized ? '还原窗口' : '最大化即时沟通'} icon={maximized ? Minimize2 : Maximize2} onClick={toggle} />}
      </div>
      <div className="chat-window-body">{content}</div>
      <button className="chat-window-collapse" aria-label="最小化即时沟通" title="收起为极简悬浮窗" onClick={minimize}>
        <ChevronsDown size={16} />
      </button>
      {!maximized && edges.map(edge => <div key={edge} className="chat-window-resize" data-edge={edge}
        {...(edge === 'se' ? { tabIndex: 0, role: 'group', 'aria-label': '调整即时沟通悬浮窗大小' } : {})}
        {...drag(edge)} />)}
    </>}
  </section>
}
