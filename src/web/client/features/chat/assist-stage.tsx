import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import { LockKeyhole, Minus, MousePointer2, Pencil, Plus, Scan, Trash2, Undo2 } from 'lucide-react'
import { IconButton } from '../../ui/controls'
import { send } from './assist-link'

const colors = ['#ff435b', '#008bff', '#ffb000']
const fit = { zoom: 1, x: 0, y: 0 }
type Point = { x: number; y: number }
type Stroke = { color: number; points: number[] }
type Action = { type: 'undo' | 'clear' } | ({ type: 'point' } & Point) | ({ type: 'stroke' } & Stroke)
const inside = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1
const clamp = (n: number, max: number) => Math.max(-max, Math.min(n, max))

function useAnnotations(channel: RTCDataChannel | undefined, sharing: boolean, revision: number, paused: boolean) {
  const [point, mark] = useState<Point>()
  const [ink, draw] = useState<Stroke[]>([])
  useEffect(() => {
    mark(undefined)
    draw([])
  }, [revision])
  useEffect(() => {
    if (!point) return
    const timer = setTimeout(() => mark(undefined), 2500)
    return () => clearTimeout(timer)
  }, [point])

  function apply(action: Action) {
    switch (action?.type) {
      case 'point':
        if (inside(action.x) && inside(action.y)) mark({ x: action.x, y: action.y })
        break
      case 'stroke': {
        const { color, points } = action
        if (Number.isInteger(color) && colors[color] && Array.isArray(points) && points.length >= 4 &&
            points.length <= 1024 && points.length % 2 === 0 && points.every(n => Number.isInteger(n) && inside(n / 1000))) {
          draw(old => [...old.slice(-39), { color, points }])
        }
        break
      }
      case 'clear': draw([]); break
      case 'undo': draw(old => old.slice(0, -1))
    }
  }
  useEffect(() => {
    if (!sharing || !channel || paused) return
    function receive({ data }: MessageEvent) {
      if (typeof data !== 'string' || data.length > 6000) return
      try {
        const action = JSON.parse(data)
        if (action?.revision === revision) apply(action)
      } catch { /* Discard malformed annotations. */ }
    }
    channel.addEventListener('message', receive)
    return () => channel.removeEventListener('message', receive)
  }, [channel, sharing, revision, paused])
  function submit(action: Action) {
    if (send(channel, { ...action, revision })) apply(action)
  }
  return { point, ink, submit }
}

type StageProps = {
  video: RefObject<HTMLVideoElement | null>; channel?: RTCDataChannel; sharing: boolean
  live: boolean; hidden: boolean; revision: number; paused: boolean
}

// Panning the viewport should not rebuild every completed stroke.
const Strokes = memo(function Strokes({ ink }: { ink: Stroke[] }) {
  return <>{ink.map((stroke, i) => <polyline key={i} points={stroke.points.join(' ')}
    vectorEffect="non-scaling-stroke" stroke={colors[stroke.color]} />)}</>
})

export function AssistStage({ video, channel, sharing, live, hidden, revision, paused }: StageProps) {
  const screen = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const draft = useRef<SVGPolylineElement>(null)
  const [ratio, setRatio] = useState(16 / 9)
  const [nativeZoom, setNativeZoom] = useState(1)
  const [view, setView] = useState(fit)
  const actualSize = Math.abs(view.zoom - nativeZoom) < .01
  const maxZoom = Math.max(4, nativeZoom)
  const [pen, setPen] = useState(false)
  const [color, choose] = useState(0)
  const { point, ink, submit } = useAnnotations(channel, sharing, revision, paused)
  const canMark = !sharing && live && channel?.readyState === 'open'
  const tools = !hidden && !paused && live
  const transform = useRef(fit)

  // Keep the point beneath the fingers or wheel fixed, and never pan past the image.
  function adjust(factor: number, dx = 0, dy = 0, anchor?: Point) {
    const node = frame.current!, area = screen.current!
    const bounds = area.getBoundingClientRect()
    const old = transform.current
    const zoom = Math.max(1, Math.min(maxZoom, old.zoom * factor))
    const diff = zoom / old.zoom - 1
    const x = old.x + dx + (anchor ? bounds.left + bounds.width / 2 + old.x - anchor.x : old.x) * diff
    const y = old.y + dy + (anchor ? bounds.top + bounds.height / 2 + old.y - anchor.y : old.y) * diff
    transform.current = zoom === 1 ? fit : {
      zoom,
      x: clamp(x, Math.max(0, node.offsetWidth * zoom - bounds.width) / 2),
      y: clamp(y, Math.max(0, node.offsetHeight * zoom - bounds.height) / 2),
    }
    setView(transform.current)
  }

  useEffect(() => {
    const player = video.current!
    function resize() {
      if (!player.videoHeight) return
      setRatio(player.videoWidth / player.videoHeight)
      if (player.clientWidth) setNativeZoom(Math.max(1, player.videoWidth / player.clientWidth))
    }
    const observer = new ResizeObserver(() => {
      resize()
      transform.current = fit
      setView(fit)
    })
    observer.observe(screen.current!)
    observer.observe(frame.current!)
    resize()
    player.addEventListener('resize', resize)
    return () => { observer.disconnect(); player.removeEventListener('resize', resize) }
  }, [video, revision])

  useEffect(() => {
    if (!tools) return
    const node = frame.current!
    const line = draft.current!
    const controller = new AbortController()
    const { signal } = controller
    const touches = new Map<number, Point>()
    let start: Point, moved = false, points: number[] = []
    const position = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY })
    function relative(p: Point) {
      const rect = node.getBoundingClientRect()
      return { x: (p.x - rect.left) / rect.width, y: (p.y - rect.top) / rect.height }
    }
    function append(p: Point) {
      const { x, y } = relative(p)
      if (!inside(x) || !inside(y) || points.length >= 1024) return
      points.push(Math.round(x * 1000), Math.round(y * 1000))
      line.setAttribute('points', points.join(' '))
    }
    const clear = () => {
      points = []
      line.removeAttribute('points')
    }
    node.addEventListener('wheel', event => {
      if (event.ctrlKey || event.metaKey) return
      event.preventDefault()
      adjust(Math.exp(-event.deltaY * 0.002), 0, 0, { x: event.clientX, y: event.clientY })
    }, { passive: false, signal })
    node.addEventListener('pointerdown', event => {
      if (event.button !== 0 || touches.size >= 2) return
      node.setPointerCapture(event.pointerId)
      start = position(event)
      touches.set(event.pointerId, start)
      moved = touches.size > 1
      if (moved) clear()
      else if (pen && canMark) append(start)
    }, { signal })
    node.addEventListener('pointermove', event => {
      const old = touches.get(event.pointerId)
      if (!old) return
      const p = position(event)
      touches.set(event.pointerId, p)
      if (touches.size === 2) {
        const other = [...touches.values()].find(item => item !== p)!
        const distance = (a: Point) => Math.hypot(a.x - other.x, a.y - other.y)
        if (distance(old) > 0) adjust(distance(p) / distance(old), 0, 0, other)
      } else if (points.length) append(p)
      else {
        if (Math.hypot(p.x - start.x, p.y - start.y) > 4) moved = true
        if (moved && transform.current.zoom > 1) adjust(1, p.x - old.x, p.y - old.y)
      }
    }, { signal })
    node.addEventListener('pointerup', event => {
      if (!touches.delete(event.pointerId) || !canMark || moved) return
      if (points.length) {
        append(position(event))
        submit({ type: 'stroke', color, points })
        clear()
      } else submit({ type: 'point', ...relative(position(event)) })
    }, { signal })
    node.addEventListener('lostpointercapture', event => {
      if (touches.delete(event.pointerId)) clear()
    }, { signal })
    return () => { controller.abort(); clear() }
  }, [tools, pen, canMark, color, channel, revision, maxZoom])

  return <>
    <div className="assist-screen" ref={screen} hidden={hidden}>
      <div className="assist-frame" ref={frame} data-pen={pen} data-zoomed={view.zoom > 1}
        style={{ aspectRatio: ratio, width: 'min(100cqw, ' + ratio * 100 + 'cqh)',
          transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.zoom + ')' }}>
        <video ref={video} autoPlay muted playsInline aria-label="共享画面" data-viewer={!sharing} />
        <svg className="assist-ink" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"
          fill="none" strokeWidth={3 / view.zoom} strokeLinecap="round" strokeLinejoin="round">
          <Strokes ink={ink} />
          <polyline ref={draft} vectorEffect="non-scaling-stroke" stroke={colors[color]} />
        </svg>
        {point && <span className="assist-pointer" style={{ left: point.x * 100 + '%', top: point.y * 100 + '%',
          transform: 'scale(' + 1 / view.zoom + ') translate(-5px,-5px)' }}>
          <MousePointer2 size={24} />
        </span>}
      </div>
      {paused && <div className="assist-cover"><LockKeyhole size={26} />{sharing ? '已暂停发送画面' : '对方已暂停共享'}</div>}
    </div>
    {tools && <div className="assist-tools" role="group" aria-label="画面工具">
      {canMark && <>
        <IconButton name="指示位置" icon={MousePointer2} aria-pressed={!pen} onClick={() => setPen(false)} />
        <IconButton name="画笔标注" icon={Pencil} aria-pressed={pen} onClick={() => setPen(true)} />
        {pen && <div className="assist-swatches">{['红色', '蓝色', '黄色'].map((name, i) =>
          <button key={name} aria-label={name} title={name} aria-pressed={i === color}
            onClick={() => choose(i)} style={{ color: colors[i] }} />)}</div>}
        <IconButton name="撤销标注" icon={Undo2} disabled={!ink.length} onClick={() => submit({ type: 'undo' })} />
        <IconButton name="清空标注" icon={Trash2} disabled={!ink.length} onClick={() => submit({ type: 'clear' })} />
        <span className="assist-split" />
      </>}
      <IconButton name="缩小比例" icon={Minus} disabled={view.zoom <= 1} onClick={() => adjust(1 / 1.25)} />
      <button className="assist-fit" aria-label="适应窗口" title="适应窗口" onClick={() => adjust(0)}>
        {Math.round(view.zoom * 100)}%
      </button>
      <IconButton name="放大比例" icon={Plus} disabled={view.zoom >= maxZoom} onClick={() => adjust(1.25)} />
      {nativeZoom > 1.01 && <IconButton name="按原始尺寸查看" icon={Scan}
        aria-pressed={actualSize} onClick={() => adjust(actualSize ? 0 : nativeZoom / view.zoom)} />}
    </div>}
  </>
}
