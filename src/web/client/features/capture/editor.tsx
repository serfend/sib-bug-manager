import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowUpRight, Check, Circle, Download, Fullscreen, LockKeyhole, Move, Pencil, Redo2, RectangleHorizontal,
  Square, Type, Undo2, X,
} from 'lucide-react'
import { box, clamp, exportCrop, move, paint, resize, type Box, type Frame, type Mark, type Point, type Tool } from './drawing'
import './editor.css'

const tools = [
  ['move', '移动或调整选区', Move], ['rectangle', '矩形', RectangleHorizontal], ['ellipse', '椭圆', Circle],
  ['arrow', '箭头', ArrowUpRight], ['pen', '画笔', Pencil], ['text', '文字', Type],
  ['privacy', '隐私遮挡', LockKeyhole], ['black', '纯黑遮挡', Square],
] as const
const colors = { 红色: '#f44443', 橙色: '#ff9911', 绿色: '#13b981', 蓝色: '#2176ff', 白色: '#ffffff', 黑色: '#131722' }
const edges = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
type Drag = { start: Point; area?: Box; edge?: string; mark?: Mark }
type EditorProps = {
  frame: Frame; cancel: () => void
  screens?: Box[]
  finish: (image: HTMLCanvasElement, format: string) => Promise<boolean>
}

function fit(frame: Frame) {
  const scale = Math.min(innerWidth / frame.width, innerHeight / frame.height)
  return { scale, left: (innerWidth - frame.width * scale) / 2, top: (innerHeight - frame.height * scale) / 2 }
}

export default function CaptureEditor({ frame, screens, cancel, finish }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag>(undefined)
  const monitor = useRef(screens?.[0])
  const [view, setView] = useState(() => fit(frame))
  const [area, select] = useState<Box>()
  const [tool, choose] = useState<Tool>('move')
  const [color, setColor] = useState(colors.红色)
  const [size, setSize] = useState(1)
  const [marks, setMarks] = useState<Mark[]>([])
  const [undone, setUndone] = useState<Mark[]>([])
  const [preview, setPreview] = useState<Mark>()
  const [caption, edit] = useState<Mark>()
  const [format, setFormat] = useState('png')
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  const [dragging, setDragging] = useState(false)
  const [hideTools, setHideTools] = useState(false)
  const { scale } = view
  const styled = ['rectangle', 'ellipse', 'pen', 'arrow', 'text'].includes(tool)
  const sizes = tool === 'text' ? [16, 24, 36] : [2, 4, 7]
  const selected = area && { left: view.left + area.x * scale, top: view.top + area.y * scale,
    width: area.width * scale, height: area.height * scale }
  function screenAt(point: Point) {
    return screens?.find(r => point.x >= r.x && point.y >= r.y && point.x < r.x + r.width && point.y < r.y + r.height)
  }
  function edgePoint(point: Point) {
    const display = screenAt(point)
    if (!display) return point
    // At fractional DPI the last reachable CSS pixel can be more than one
    // source pixel short of the exclusive right/bottom edge of the display.
    const right = display.x + display.width, bottom = display.y + display.height
    return {
      x: (right - point.x) * scale <= 1.01 ? right : point.x,
      y: (bottom - point.y) * scale <= 1.01 ? bottom : point.y,
    }
  }
  useLayoutEffect(() => {
    const root = dialog.current!
    root.showModal()
    root.focus()
    const layout = () => setView(fit(frame))
    window.addEventListener('resize', layout)
    return () => { window.removeEventListener('resize', layout); root.close() }
  }, [frame])
  useLayoutEffect(() => {
    paint(canvas.current!, frame, area, preview ? [...marks, preview] : marks)
  }, [area, frame, marks, preview])
  useLayoutEffect(() => {
    const row = bar.current
    if (!row) return
    // The bottom-right corner of a cross-screen selection may fall in a gap.
    // Keep the entire toolbar on the display where the pointer was released.
    const screen = monitor.current
    const left = screen ? view.left + screen.x * scale : 0
    const top = screen ? view.top + screen.y * scale : 0
    const width = screen ? screen.width * scale : innerWidth
    const height = screen ? screen.height * scale : innerHeight
    row.style.maxWidth = width - 12 + 'px'
    row.style.maxHeight = height - 16 + 'px'
    const below = selected ? selected.top + selected.height + 12 : top + height - row.offsetHeight - 24
    const y = selected && below + row.offsetHeight > top + height - 8 ? selected.top - row.offsetHeight - 12 : below
    row.style.left = Math.max(left + 6, Math.min(left + width - row.offsetWidth - 6,
      selected ? selected.left + selected.width - row.offsetWidth : left + (width - row.offsetWidth) / 2)) + 'px'
    row.style.top = (y < top + 6 || y + row.offsetHeight > top + height ? top + height - row.offsetHeight - 10 : y) + 'px'
  })

  function add(mark: Mark) {
    setMarks(previous => [...previous, mark])
    setUndone([])
  }
  function saveCaption() {
    if (caption?.text?.trim()) add(caption)
    edit(undefined)
  }
  function history(redo: boolean) {
    const last = (redo ? undone : marks).at(-1)
    if (!last) return
    setMarks(redo ? [...marks, last] : marks.slice(0, -1))
    setUndone(redo ? undone.slice(0, -1) : [...undone, last])
  }
  function full() {
    dialog.current?.focus()
    setHideTools(false)
    choose('move')
    select({ x: 0, y: 0, width: frame.width, height: frame.height })
  }
  async function output(save = false) {
    if (!area || !area.width || !area.height || busy) return
    report('')
    setBusy(true)
    try {
      const list = caption?.text?.trim() ? [...marks, caption] : marks
      if (await finish(exportCrop(frame, area, list), save ? format : '')) cancel()
    } catch {
      report(save ? '保存失败，请重试' : '无法访问剪贴板，请检查权限或另存为图片')
    } finally { setBusy(false) }
  }
  useLayoutEffect(() => {
    function keydown(e: KeyboardEvent) {
      e.stopPropagation()
      if (e.isComposing || busy) return
      const key = e.key.toLowerCase()
      const ctrl = e.ctrlKey || e.metaKey
      if (key === 'escape') {
        e.preventDefault()
        if (caption) edit(undefined)
        else cancel()
        return
      }
      if (drag.current || key === 'tab') return
      if (caption && !ctrl && key === 'enter') { e.preventDefault(); saveCaption(); return }
      if (caption && !(ctrl && key === 's')) return
      if (ctrl && key === 'a') full()
      else if (area && ctrl && ['z', 'y'].includes(key)) history(key === 'y' || e.shiftKey)
      else if (area && ctrl && ['s', 'c'].includes(key)) void output(key === 's')
      else if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLButtonElement) return
      else if (screens && key === ' ' && !ctrl && !e.repeat) setHideTools(hidden => !hidden)
      else if (key === 'enter') { if (area) void output(); else full() }
      else if (area && key.startsWith('arrow')) {
        const step = e.shiftKey ? 10 : 1
        select(move(area, key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
          key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0, frame))
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  })
  function point(e: PointerEvent) {
    return { x: clamp((e.clientX - view.left) / scale, frame.width), y: clamp((e.clientY - view.top) / scale, frame.height) }
  }
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (busy || e.button !== 0 || !e.isPrimary) return
    if (caption) { dialog.current?.focus(); return }
    report('')
    const start = point(e)
    const edge = (e.target as HTMLElement).dataset.edge
    const inside = area && start.x >= area.x && start.x <= area.x + area.width &&
      start.y >= area.y && start.y <= area.y + area.height
    if (area && (edge || (inside && tool === 'move'))) drag.current = { start, area, edge }
    else if (area && tool !== 'move') {
      if (!inside) return
      const mark = { start, end: start, tool, color, size: sizes[size] / scale }
      if (tool === 'text') {
        // Keep the following mouse down from blurring the newly mounted input.
        e.preventDefault()
        edit(mark)
        return
      }
      drag.current = { start, mark }
    } else {
      drag.current = { start }
      select(undefined)
    }
    dialog.current?.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
  }
  function update(e: PointerEvent, done = false) {
    const state = drag.current
    if (!state || !e.isPrimary) return
    const { start, area: origin, edge, mark } = state
    const end = point(e)
    if (done) monitor.current = screenAt(end) ?? screenAt(start) ?? monitor.current
    if (mark) {
      if (area) {
        end.x = area.x + clamp(end.x - area.x, area.width)
        end.y = area.y + clamp(end.y - area.y, area.height)
      }
      mark.end = end
      if (mark.tool === 'pen') (mark.points ??= []).push(end)
      if (done) add(mark)
      else setPreview({ ...mark })
    } else {
      const next = !origin ? box(edgePoint(start), edgePoint(end)) : edge ? resize(origin, edge, edgePoint(end)) :
        move(origin, end.x - start.x, end.y - start.y, frame)
      if (done && !origin && next.width < 2 && next.height < 2) {
        const screen = screenAt(start)
        if (screen) select(screen)
        else full()
      }
      else select(done && (next.width < 2 || next.height < 2) ? origin : next)
    }
    if (done) stop()
  }
  function stop() {
    drag.current = undefined
    setDragging(false)
    setHideTools(false)
    setPreview(undefined)
  }
  return <dialog ref={dialog} className="capture-editor" aria-label="截图与标注" onCancel={e => e.preventDefault()}
    onContextMenu={e => { e.preventDefault(); if (!busy) cancel() }}>
    <div className="capture-surface" onPointerDown={begin} onPointerMove={e => update(e)}
      onPointerUp={e => update(e, true)} onPointerCancel={stop}
      onDoubleClick={() => { if (area && tool === 'move') void output() }}>
      <canvas ref={canvas} width={frame.width} height={frame.height} style={{
        left: view.left, top: view.top, width: frame.width * scale, height: frame.height * scale,
      }} />
      {area && selected && <div className="capture-box" style={{ ...selected, cursor: tool === 'move' ? 'move' : 'crosshair' }}>
        <span style={{ top: selected.top < 34 ? 6 : -32, left: Math.min(0, innerWidth - selected.left - 138) }}>
          {area.width} × {area.height}
        </span>
        {tool === 'move' && !dragging && edges.map(edge => <i key={edge} data-edge={edge} style={{
          left: edge.includes('w') ? 0 : edge.includes('e') ? '100%' : '50%',
          top: edge.includes('n') ? 0 : edge.includes('s') ? '100%' : '50%',
          cursor: edge + '-resize',
        }} />)}
      </div>}
    </div>
    {caption && <input className="capture-text" aria-label="标注文字" autoFocus style={{
      left: view.left + caption.start.x * scale, top: view.top + caption.start.y * scale,
      color: caption.color, fontSize: caption.size * scale,
      maxWidth: Math.max(60, (frame.width - caption.start.x) * scale),
    }} value={caption.text ?? ''} onChange={e => edit({ ...caption, text: e.target.value })} onBlur={saveCaption} />}
    {!dragging && !hideTools && <div className="capture-bar" ref={bar} role="toolbar" aria-label="截图工具"
      onMouseDown={e => { if (e.target instanceof Element && e.target.closest('button')) e.preventDefault() }}>
      <div>
        <button title="全屏" aria-label="全屏" onClick={full}><Fullscreen /></button>
        {area && <>
          <b />
          {tools.map(([key, label, Icon]) => <button key={key} title={label} aria-label={label}
            aria-pressed={key === tool} onClick={() => { saveCaption(); choose(key) }}>
            <Icon fill={key === 'black' ? '#000' : 'none'} /></button>)}
          <b />
          <button title="撤销" aria-label="撤销" disabled={!marks.length} onClick={() => history(false)}><Undo2 /></button>
          <button title="重做" aria-label="重做" disabled={!undone.length} onClick={() => history(true)}><Redo2 /></button>
          <b />
          <select aria-label="保存格式" value={format} onChange={e => setFormat(e.target.value)}>
            <option value="png">PNG</option><option value="jpg">JPEG</option><option value="bmp">BMP</option>
          </select>
          <button title="另存为图片" aria-label="另存为图片" disabled={busy} onClick={() => void output(true)}><Download /></button>
        </>}
        <button title="取消截图" aria-label="取消截图" disabled={busy} onClick={cancel}><X /></button>
        {area && <button title="完成并复制" aria-label="完成并复制" className="capture-done"
          disabled={busy} onClick={() => void output()}><Check /></button>}
      </div>
      {styled && <div>
        {Object.entries(colors).map(([name, value]) => <button key={name} aria-pressed={color === value}
          title={name} aria-label={name} onClick={() => setColor(value)}><i style={{ background: value }} /></button>)}
        <b />
        {sizes.map((width, i) => {
          const label = (tool === 'text' ? '字号 ' : '线宽 ') + width
          return <button key={width} title={label} aria-label={label} aria-pressed={i === size} onClick={() => setSize(i)}>
            {tool === 'text' ? width : <i style={{ width: width + 2, height: width + 2 }} />}
          </button>
        })}
      </div>}
      {error && <div role="alert">{error}</div>}
    </div>}
  </dialog>
}
