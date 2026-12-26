import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
  type CSSProperties,
  type ButtonHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, X, type LucideIcon } from 'lucide-react'

// A child picker can be a DOM sibling of its parent, even outside the modal.
type Layer = { root: HTMLElement; popup: boolean; opener: Element | null; close: () => void }
const layers: Layer[] = []

function tabStops(root: HTMLElement) {
  const controls = root.querySelectorAll<HTMLElement>(
    'button, input, select, textarea, a[href], [tabindex], [contenteditable="true"]',
  )
  return Array.from(controls).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(':disabled, [inert] *') &&
      el.getClientRects().length &&
      getComputedStyle(el).visibility === 'visible',
  )
}

function layerKey(e: KeyboardEvent) {
  const top = layers.at(-1)
  if (!top || e.defaultPrevented || e.isComposing) return
  if ((e.key === 'Escape' || e.key === 'Tab') && document.querySelector('dialog:modal')) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) top.close()
    return
  }
  if (e.altKey || e.ctrlKey || e.metaKey) return
  const active = document.activeElement
  if (e.key === 'Tab') {
    const stops = tabStops(top.root)
    const edge = e.shiftKey ? stops[0] : stops.at(-1)
    if (active !== edge && active !== top.root && top.root.contains(active)) return
    e.preventDefault()
    const next = (e.shiftKey ? stops.at(-1) : stops[0]) ?? top.root
    next.focus()
    return
  }
  // Leave editing and native select navigation to the browser.
  if (!top.popup || !(active instanceof HTMLButtonElement) || e.shiftKey) return
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const stops = tabStops(top.root)
  const index = stops.indexOf(active)
  if (index < 0) return
  e.preventDefault()
  const step = e.key === 'ArrowDown' ? 1 : -1
  const next = (index + step + stops.length) % stops.length
  stops[e.key === 'Home' ? 0 : e.key === 'End' ? stops.length - 1 : next].focus()
}

function outsidePress(e: PointerEvent) {
  const target = e.target as Node
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]
    if (!layer.popup || layer.root.contains(target) || layer.opener?.contains(target)) break
    layer.close()
  }
}

function useLayer(
  ref: RefObject<HTMLElement | null>,
  shown: boolean,
  close: () => void,
  trigger?: RefObject<HTMLButtonElement | null>,
) {
  // Capture before React runs autoFocus. A menu item may unmount as it opens a dialog.
  const [origin] = useState(() =>
    trigger ? null : { active: document.activeElement, fallback: layers.at(-1)?.opener },
  )
  const dismiss = useRef(close)
  useLayoutEffect(() => {
    dismiss.current = close
  }, [close])
  useLayoutEffect(() => {
    const root = ref.current
    if (!shown || !root) return
    const opener = trigger?.current ?? (origin?.active?.isConnected ? origin.active : origin?.fallback ?? null)
    const layer = { root, opener, popup: !!trigger, close: () => dismiss.current() }
    layers.push(layer)
    if (layers.length === 1) {
      document.addEventListener('keydown', layerKey, true)
      document.addEventListener('pointerdown', outsidePress, true)
    }
    // Wait for the popup's position and scroll bounds before focusing a selected item.
    queueMicrotask(() => {
      if (layers.at(-1) !== layer || root.contains(document.activeElement)) return
      const stops = tabStops(root)
      let initial = stops[0] ?? root
      if (!trigger) {
        initial =
          stops.find((el) => el.matches('.dialog-body :is(input, textarea, select)')) ??
          root.querySelector<HTMLElement>(':scope > header > button') ??
          initial
      } else if (initial.matches('.menu-item')) {
        initial = stops.find((el) => el.matches('.selected')) ?? initial
      }
      initial.focus()
    })
    return () => {
      layers.splice(layers.indexOf(layer), 1)
      if (!layers.length) {
        document.removeEventListener('keydown', layerKey, true)
        document.removeEventListener('pointerdown', outsidePress, true)
      }
      // Let unmounts, explicit focus (e.g. mentions) and the next dialog settle first.
      queueMicrotask(() => {
        if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected)
          opener.focus({ preventScroll: true })
      })
    }
  }, [ref, shown, origin, trigger])
}

export function IconButton({
  name,
  icon: Icon,
  ...props
}: { name: string; icon: LucideIcon } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={name} title={name} className="icon-btn" {...props}>
      <Icon size={17} />
    </button>
  )
}

type MenuProps = {
  trigger: ReactNode
  name: string
  className?: string
  align?: 'left' | 'right'
  wide?: number
  children: (close: () => void) => ReactNode
  disabled?: boolean
  tip?: string
}
export function Popup({
  trigger,
  name,
  className = '',
  align = 'left',
  wide = 168,
  children,
  disabled,
  tip,
}: MenuProps) {
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const [shown, toggle] = useState(false)
  const [style, position] = useState<CSSProperties>({})
  const close = () => toggle(false)
  useLayer(panel, shown, close, button)
  useLayoutEffect(() => {
    if (!shown) return
    function place() {
      if (!button.current || !panel.current) return
      const box = button.current.getBoundingClientRect()
      const width = Math.min(wide, window.innerWidth - 24)
      const left = Math.max(
        12,
        Math.min(innerWidth - width - 12, align === 'left' ? box.left : box.right - width),
      )
      const above =
        innerHeight - box.bottom < panel.current.scrollHeight + 16 && box.top > innerHeight - box.bottom
      position({
        left,
        width,
        top: above ? 'auto' : box.bottom + 6,
        bottom: above ? innerHeight - box.top + 6 : 'auto',
        maxHeight: Math.min(420, (above ? box.top : innerHeight - box.bottom) - 16),
      })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [shown, align, wide])
  return (
    <>
      <button
        type="button"
        aria-label={name}
        title={tip}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-controls={shown ? panelId : undefined}
        aria-expanded={shown}
        ref={button}
        className={className}
        onClick={(e) => {
          e.stopPropagation()
          toggle(!shown)
        }}
      >
        {trigger}
      </button>
      {shown &&
        createPortal(
          <div
            id={panelId}
            ref={panel}
            role="dialog"
            aria-label={name}
            tabIndex={-1}
            className="popup"
            style={style}
            onClick={(e) => e.stopPropagation()}
          >
            {children(close)}
          </div>,
          document.body,
        )}
    </>
  )
}
export function MenuItem({
  children,
  onClick,
  selected,
  disabled = false,
}: {
  children: ReactNode
  onClick: () => void
  selected?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      className={'menu-item' + (selected ? ' selected' : '')}
      onClick={onClick}
    >
      {children}
      {selected && <Check size={15} />}
    </button>
  )
}

export function Modal({
  title,
  close,
  children,
  footer,
  drawer = false,
  small = false,
}: {
  title: ReactNode
  close: () => void
  children: ReactNode
  footer?: ReactNode
  drawer?: boolean
  small?: boolean
}) {
  const dialog = useRef<HTMLElement>(null)
  const titleId = useId()
  useLayer(dialog, true, close)
  return (
    <div
      className={'backdrop' + (drawer ? ' to-right' : '')}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        close()
      }}
    >
      <section
        ref={dialog}
        aria-modal="true"
        aria-labelledby={titleId}
        role="dialog"
        tabIndex={-1}
        className={drawer ? 'drawer' : 'dialog' + (small ? ' small' : '')}
      >
        <header>
          <h2 id={titleId}>{title}</h2>
          <IconButton name="关闭" icon={X} onClick={close} />
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </section>
    </div>
  )
}
