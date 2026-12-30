import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLayer, usePopupPosition } from '../../ui/controls'

export type MenuAnchor = { button: HTMLButtonElement; point?: { left: number; top: number } }

export function useChatMenu() {
  const [anchor, show] = useState<MenuAnchor>()
  const trigger = {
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
  return { trigger, anchor, close: () => show(undefined) }
}

type MenuProps = {
  anchor: MenuAnchor
  close: () => void
  name: string
  role: 'dialog' | 'menu'
  className: string
  width: number
  align?: 'left' | 'right'
  children: ReactNode
}

export function ChatMenu(props: MenuProps) {
  const { point } = props.anchor
  return <MenuPanel key={point && point.left + ':' + point.top} {...props} />
}

function MenuPanel({ anchor, close, name, role, className, width, align, children }: MenuProps) {
  const panel = useRef<HTMLDivElement>(null)
  const button = useRef(anchor.button)
  const cursor = useRef<HTMLSpanElement>(null)
  const { point } = anchor
  useLayer(panel, true, close, button)
  const style = usePopupPosition(point ? cursor : button, panel, true, width, point ? 'left' : align, 496)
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
  return createPortal(<>
    {point && <span ref={cursor} aria-hidden="true" style={{ position: 'fixed', ...point }} />}
    <div ref={panel} className={'popup ' + className} style={style} role={role} aria-label={name}
      onContextMenu={(e) => e.preventDefault()}>
      {children}
    </div>
  </>, document.body)
}
