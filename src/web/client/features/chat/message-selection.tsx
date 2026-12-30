import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Check, Forward, Trash2, Undo2, X } from 'lucide-react'
import { messageSelectionLimit, recallWindow } from '../../../../shared/chat-content.mjs'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import type { ChatMessage, ThreadProps } from './chat-model'
import ForwardToChat from './forward-issue'
import './message-selection.css'

type Drag = {
  pointer: number
  x: number
  y: number
  text?: DOMRect
  picked?: Set<number>
  frame?: number
}
type Box = { left: number; top: number; width: number; height: number }

export function useMessageSelection(view: RefObject<HTMLDivElement | null>, props: ThreadProps) {
  const { messages } = props
  const { toast } = useApp()
  const [ids, setIds] = useState<Set<number>>()
  const [box, draw] = useState<Box>()
  const drag = useRef<Drag>(undefined)
  const anchor = useRef<number>(undefined)
  const ignoreClick = useRef(false)
  const selected = messages.filter(m => ids?.has(m.id))
  const limit = () => toast('一次最多选择 ' + messageSelectionLimit + ' 条消息')
  const clear = () => { setIds(undefined); anchor.current = undefined }

  useEffect(() => () => cancelAnimationFrame(drag.current?.frame ?? 0), [])
  useEffect(() => {
    if (ids?.size && !selected.length && !box) clear()
  }, [ids, selected.length, box])

  function toggle(id: number, range = false) {
    const next = new Set(selected.map(m => m.id))
    if (range && anchor.current) {
      const lo = Math.min(id, anchor.current), hi = Math.max(id, anchor.current)
      for (const m of messages) if (m.id >= lo && m.id <= hi) next.add(m.id)
    } else {
      if (next.has(id)) next.delete(id)
      else next.add(id)
      anchor.current = id
    }
    if (next.size > messageSelectionLimit) return limit()
    setIds(next)
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    ignoreClick.current = false
    const target = event.target as HTMLElement
    if (!event.isPrimary || event.button !== 0 || event.pointerType === 'touch' ||
        target.closest('a,input,button:not(.message-check),[role="dialog"]')) return
    const area = event.currentTarget, bounds = area.getBoundingClientRect()
    if (event.clientX >= bounds.left + area.clientWidth) return
    // Preserve native text selection within a bubble until the pointer leaves it.
    const text = !ids ? target.closest('.thread-bubble')?.getBoundingClientRect() : undefined
    drag.current = { pointer: event.pointerId, x: event.clientX - bounds.left,
      y: event.clientY - bounds.top + area.scrollTop, text }
    if (!text && !ids) event.preventDefault()
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current, area = view.current
    if (!area || !current || current.pointer !== event.pointerId || !(event.buttons & 1)) return
    const { clientX, clientY } = event
    const bounds = area.getBoundingClientRect()
    if (!current.picked) {
      if (current.text && clientY >= current.text.top && clientY <= current.text.bottom) return
      if (Math.hypot(clientX - bounds.left - current.x, clientY - bounds.top + area.scrollTop - current.y) < 5) return
      area.setPointerCapture(event.pointerId)
      window.getSelection()?.removeAllRanges()
      ignoreClick.current = true
    }
    cancelAnimationFrame(current.frame ?? 0)
    function paint(area: HTMLDivElement, current: Drag) {
      const x = Math.max(0, Math.min(area.clientWidth, clientX - bounds.left))
      const y = Math.max(0, Math.min(area.clientHeight, clientY - bounds.top)) + area.scrollTop
      const top = Math.min(current.y, y), bottom = Math.max(current.y, y)
      const left = Math.min(current.x, x), right = Math.max(current.x, x)
      const next = new Set(ids)
      for (const row of area.querySelectorAll<HTMLElement>('[data-message]')) {
        if (row.offsetTop <= bottom && row.offsetTop + row.offsetHeight >= top &&
            row.offsetLeft <= right && row.offsetLeft + row.offsetWidth >= left) next.add(Number(row.dataset.message))
      }
      current.picked = next
      draw({ top, left, width: right - left, height: bottom - top })
      const speed = clientY < bounds.top + 24 ? -10 : clientY > bounds.bottom - 24 ? 10 : 0
      if (speed && (speed < 0 ? area.scrollTop > 0 : area.scrollTop + area.clientHeight < area.scrollHeight)) {
        current.frame = requestAnimationFrame(() => { area.scrollTop += speed; paint(area, current) })
      }
    }
    paint(area, current)
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current || current.pointer !== event.pointerId) return
    cancelAnimationFrame(current.frame ?? 0)
    drag.current = undefined
    draw(undefined)
    if (current.picked?.size && event.type === 'pointerup') {
      if (current.picked.size > messageSelectionLimit) return limit()
      setIds(current.picked)
      anchor.current = [...current.picked].at(-1)
    }
  }
  function click(event: MouseEvent<HTMLDivElement>) {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-message]')
    if (ignoreClick.current && event.detail) {
      ignoreClick.current = false
      event.preventDefault()
      event.stopPropagation()
    } else if (row && !ids && (event.ctrlKey || event.metaKey || event.shiftKey)) {
      event.preventDefault()
      event.stopPropagation()
      toggle(Number(row.dataset.message))
    }
  }
  return {
    active: !!ids, select: toggle,
    picked: (id: number) => (drag.current?.picked ?? ids)?.has(id),
    handlers: { onPointerDown: start, onPointerMove: move, onPointerUp: end, onPointerCancel: end,
      onLostPointerCapture: end, onClickCapture: click },
    rectangle: box && <div className="message-marquee" style={box} />,
    checkbox: (id: number, index: number) => ids && <button type="button" className="message-check" role="checkbox"
      aria-label={'选择第 ' + (index + 1) + ' 条消息'} aria-checked={ids.has(id)} onClick={e => toggle(id, e.shiftKey)}>
      <span>{ids.has(id) && <Check size={14} strokeWidth={3} />}</span>
    </button>,
    toolbar: ids && <BatchBar {...props} selected={selected} close={clear} all={() => {
      if (messages.length > messageSelectionLimit) return limit()
      setIds(new Set(selected.length === messages.length ? [] : messages.map(m => m.id)))
    }} />,
  }
}

type Action = { operation: 'delete' | 'recall' | 'forward'; ids: number[] }

function BatchBar({ selected, room, batch, writable, messages, close, all }: ThreadProps & {
  selected: ChatMessage[]; close: () => void; all: () => void
}) {
  const { user, toast } = useApp()
  const [action, ask] = useState<Action>()
  const [busy, wait] = useState(false)
  const [, tick] = useState(0)
  const live = selected.filter(m => !m.recalled)
  const eligible = live.filter(m => m.sender === user.id && m.created + recallWindow > Date.now())
  const expires = eligible.length ? eligible[0].created + recallWindow : 0
  useEffect(() => {
    if (!expires) return
    const timer = window.setTimeout(() => tick(n => n + 1), Math.max(1, expires - Date.now() + 1))
    return () => clearTimeout(timer)
  }, [expires])
  useEffect(() => {
    if (action) return
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) close()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [action, close])
  const choose = (operation: Action['operation'], rows: ChatMessage[]) => ask({ operation, ids: rows.map(m => m.id) })
  async function confirm() {
    if (!action || action.operation === 'forward' || busy) return
    wait(true)
    try {
      await batch(action.operation, action.ids)
      toast((action.operation === 'delete' ? '已删除 ' : '已撤回 ') + action.ids.length + ' 条消息')
      close()
    } catch (error) {
      toast((error as Error).message)
      ask(undefined)
    } finally { wait(false) }
  }
  const removing = action?.operation === 'delete'
  return <div className="message-batch" role="group" aria-label="消息多选">
    <div>
      <strong aria-live="polite">已选 {selected.length} 条</strong>
      <button className="link" onClick={all}>{selected.length === messages.length ? '取消全选' : '全选'}</button>
    </div>
    <div className="message-batch-tools">
      {writable && <button className="btn primary" disabled={!live.length} aria-label="合并转发"
        title={live.length !== selected.length ? '已撤回的消息不会转发' : undefined}
        onClick={() => choose('forward', live)}><Forward size={16} />合并转发{live.length !== selected.length && ' (' + live.length + ')'}</button>}
      {writable && <button className="btn" disabled={!eligible.length} aria-label="批量撤回"
        title="仅撤回自己在两分钟内发送的消息" onClick={() => choose('recall', eligible)}>
        <Undo2 size={16} />撤回{eligible.length !== selected.length && ' (' + eligible.length + ')'}</button>}
      <button className="btn batch-delete" disabled={!selected.length} aria-label="批量删除"
        onClick={() => choose('delete', selected)}><Trash2 size={16} />删除</button>
    </div>
    <IconButton icon={X} name="退出多选" onClick={close} />
    {action && createPortal(action.operation === 'forward' ?
      <ForwardToChat record={{ source: room.id, ids: action.ids }} close={() => ask(undefined)} onSent={close} /> :
      <Modal small title={removing ? '批量删除消息' : '批量撤回消息'} close={() => !busy && ask(undefined)} footer={<>
        <button className="btn" disabled={busy} onClick={() => ask(undefined)}>取消</button>
        <button className={removing ? 'btn message-delete' : 'btn primary'} disabled={busy} onClick={confirm}>
          {removing ? '确认删除' : '确认撤回'}</button>
      </>}>
        <p>{removing ? '从你的聊天记录中删除 ' + action.ids.length + ' 条消息？删除后无法恢复，不影响其他成员。' :
          '撤回你在两分钟内发送的 ' + action.ids.length + ' 条消息？其他成员将无法再查看原文。'}</p>
        {!removing && selected.length > action.ids.length && <p>其余 {selected.length - action.ids.length} 条消息将保留。</p>}
      </Modal>, document.body)}
  </div>
}
