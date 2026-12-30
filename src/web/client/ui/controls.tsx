import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
  type CSSProperties,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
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

export function useLayer(
  ref: RefObject<HTMLElement | null>,
  shown: boolean,
  close: () => void,
  trigger?: RefObject<HTMLButtonElement | null>,
  popup = !!trigger,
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
    const layer = { root, opener, popup, close: () => dismiss.current() }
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
      if (!popup) {
        initial =
          stops.find((el) => el.matches('.dialog-body :is(input, textarea, select)')) ??
          root.querySelector<HTMLElement>(':scope > header > button') ??
          initial
      } else if (initial.matches('.menu-item')) {
        initial = stops.find((el) => el.matches('.selected:not(.selection-group > button)')) ?? initial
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
        // A sliding sidebar stays mounted while it leaves the viewport.
        if ((document.activeElement === document.body || root.contains(document.activeElement)) &&
            opener instanceof HTMLElement && opener.isConnected)
          opener.focus({ preventScroll: true })
      })
    }
  }, [ref, shown, origin, trigger, popup])
}

// Move only the marker, never the buttons. Read both positions in the *current*
// layout so changing fonts, wrapping and resizing cannot leave a stale offset.
export function SelectionGroup({ className = 'switcher', ...props }: HTMLAttributes<HTMLDivElement>) {
  const group = useRef<HTMLDivElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const active = group.current?.querySelector<HTMLElement>(
      ':scope > button:is([aria-pressed="true"], [aria-selected="true"])',
    ) ?? null
    const from = previous.current
    if (active === from) return
    previous.current = active
    if (!active || !from?.isConnected || !active.offsetWidth || active.offsetTop !== from.offsetTop) return
    active.style.setProperty('--marker-x', (from.offsetLeft - active.offsetLeft) + 'px')
    active.style.setProperty('--marker-scale', String(from.offsetWidth / active.offsetWidth))
  })
  return <div ref={group} role="group" className={className + ' selection-group'} {...props}
    onKeyDown={(event) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
          event.nativeEvent.isComposing || !(event.target instanceof HTMLButtonElement)) return
      const { key } = event
      if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(
        ':scope > button:is([aria-pressed], [role="tab"][aria-selected]):enabled',
      ))
      const index = buttons.indexOf(event.target)
      if (index === -1) return
      event.preventDefault()
      const step = key === 'ArrowRight' ? 1 : -1
      const next = buttons[key === 'Home' ? 0 : key === 'End' ? buttons.length - 1 :
        (index + step + buttons.length) % buttons.length]
      next.focus()
      if (next !== event.target) next.click()
    }} />
}

export function IconHint({ anchor, text, dismiss }: {
  anchor: HTMLButtonElement; text: ReactNode; dismiss: () => void
}) {
  const hint = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = hint.current!
    const { left, top, width, bottom } = anchor.getBoundingClientRect()
    const centered = left + (width - el.offsetWidth) / 2
    el.style.left = Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, centered)) + 'px'
    el.style.top = (top >= el.offsetHeight + 16 ? top - el.offsetHeight - 7 : bottom + 7) + 'px'
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('keydown', dismiss, true)
    return () => {
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('keydown', dismiss, true)
    }
  }, [anchor, text, dismiss])
  return createPortal(<div ref={hint} role="tooltip" className="icon-hint">{text}</div>,
    anchor.closest('dialog:modal') ?? document.body)
}

export function IconButton({
  name,
  icon: Icon,
  title = name,
  children,
  ...props
}: { name: string; icon: LucideIcon } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const [anchor, showHint] = useState<HTMLButtonElement>()
  const dismiss = () => showHint(undefined)
  return <>
    <button type="button" aria-label={name} title={props.disabled ? title : undefined} className="icon-btn"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse' && !event.buttons && !props.disabled) showHint(event.currentTarget)
      }}
      onPointerLeave={dismiss} onPointerDown={dismiss} {...props}>
      <Icon size={17} />
      {children}
    </button>
    {anchor && !props.disabled && <IconHint anchor={anchor} text={title} dismiss={dismiss} />}
  </>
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
  const close = useCallback(() => toggle(false), [])
  useLayer(panel, shown, close, button)
  const style = usePopupPosition(button, panel, shown, wide, align)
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

export function usePopupPosition(
  button: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>,
  shown: boolean, wide: number | 'anchor', align: 'left' | 'right' = 'left', maxHeight = 420,
) {
  const [style, position] = useState<CSSProperties>({})
  useLayoutEffect(() => {
    if (!shown) return
    const viewport = wide === 'anchor' ? window.visualViewport : null
    function place(event?: Event) {
      if (!button.current || !panel.current || event?.target === panel.current) return
      const box = button.current.getBoundingClientRect()
      const width = Math.min(wide === 'anchor' ? Math.max(264, box.width) : wide, window.innerWidth - 24)
      const left = Math.max(
        12,
        Math.min(innerWidth - width - 12, align === 'left' ? box.left : box.right - width),
      )
      const top = viewport?.offsetTop ?? 0
      const before = box.top - top
      const after = (viewport?.height ?? innerHeight) + top - box.bottom
      // A search list can grow after opening. Keep its direction stable as results change.
      const height = wide === 'anchor' ? maxHeight : panel.current.scrollHeight
      const above = after < height + 16 && before > after
      const center = Math.min(width, Math.max(0, box.left + box.width / 2 - left))
      position({
        left,
        width,
        transformOrigin: center + 'px ' + (above ? 'bottom' : 'top'),
        top: above ? 'auto' : box.bottom + 6,
        bottom: above ? innerHeight - box.top + 6 : 'auto',
        maxHeight: Math.min(maxHeight, (above ? before : after) - 16),
      })
    }
    place()
    // A keyboard user can open the next layer while its anchor is still moving.
    function settle(e: Event) {
      if (e.target instanceof Element && e.target.contains(button.current)) place()
    }
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    window.addEventListener('animationend', settle)
    window.addEventListener('transitionend', settle)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
      window.removeEventListener('animationend', settle)
      window.removeEventListener('transitionend', settle)
    }
  }, [shown, align, wide, button, panel, maxHeight])
  return style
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
  step,
  small = false,
}: {
  title: ReactNode
  close: () => void
  children: ReactNode
  footer?: ReactNode
  drawer?: boolean
  step?: -1 | 1
  small?: boolean
}) {
  const dialog = useRef<HTMLElement>(null)
  const titleId = useId()
  useLayer(dialog, true, close)
  return (
    <div
      className={'backdrop' + (drawer ? ' to-right' : '')}
      data-step={step}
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
