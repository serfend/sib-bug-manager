import { useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  ArrowUpRight, Bug, ChevronLeft, ChevronRight, Folder, FolderOpen, ListTodo, LocateFixed, MapPin, Maximize,
  Minus, Plus, Star, UsersRound, Workflow,
} from 'lucide-react'
import { IconButton } from '../../ui/controls'
import { pathTo, type Branch, type TreeProps } from './hierarchy'

const width = 182
const height = 70
const gap = 56
const pitch = height + 20
const origin = 100
type Point = { x: number; y: number }

// Directory order is preorder. Give each visible leaf a lane, then center parents on their children.
function layout(branches: Branch[]) {
  const positions = new Map<Branch, Point>()
  let lanes = 0
  let right = 0
  for (const [i, branch] of branches.entries()) {
    const x = origin + gap + branch.depth * (width + gap)
    const leaf = !(branches[i + 1]?.depth > branch.depth)
    positions.set(branch, { x, y: leaf ? lanes++ * pitch + height / 2 : 0 })
    right = Math.max(right, x + width)
  }
  const roots: Point[] = []
  for (let i = branches.length - 1; i >= 0; i--) {
    const branch = branches[i]
    const point = positions.get(branch)!
    if (!point.y) {
      const children = branch.children.filter(child => positions.has(child))
      point.y = (positions.get(children[0])!.y + positions.get(children[children.length - 1])!.y) / 2
    }
    if (!branch.parent) roots.push(point)
  }
  const workspace = { x: origin, y: (roots[0].y + roots[roots.length - 1].y) / 2 }
  return { positions, workspace, width: right, height: lanes * pitch - (pitch - height) }
}

function connector(start: Point, end: Point) {
  const mid = (start.x + end.x) / 2
  const bend = Math.sign(end.y - start.y) * 9
  return !bend ? `M${start.x} ${start.y}H${end.x}` :
    `M${start.x} ${start.y}H${mid - 9}q9 0 9 ${bend}V${end.y - bend}q0 ${bend} 9 ${bend}H${end.x}`
}

export function ProjectMap({ branches, selected, filtered, collapsed, choose, toggle, move, quick, focusRequest }: TreeProps & {
  move?: (id: number, destination: number | null) => void
}) {
  const port = useRef<HTMLDivElement>(null)
  const drag = useRef<Point | null>(null)
  const [size, resize] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState<number | 'fit'>()
  const [source, startMove] = useState<number>()
  const [target, highlight] = useState<number | null>()
  const dragged = source && branches.find(node => node.project.id === source)
  function endMove() {
    startMove(undefined)
    highlight(undefined)
  }
  function dropZone(branch?: Branch) {
    if (!dragged || dragged.project.parentId === branch?.project.id ||
      (branch && pathTo(branch).includes(dragged))) return {}
    const destination = branch?.project.id ?? null
    return {
      'data-drop': target === destination,
      onDragOver(event: DragEvent) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        highlight(destination)
      },
      onDragLeave(event: DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) highlight(undefined)
      },
      onDrop(event: DragEvent) {
        event.preventDefault()
        endMove()
        move?.(dragged.project.id, destination)
      },
    }
  }
  const map = useMemo(() => layout(branches), [branches])
  const path = new Set(pathTo(selected))
  const fit = Math.min(1, size.width / map.width, size.height / map.height)
  const scale = zoom === 'fit' ? fit : zoom ?? Math.max(.78, fit)
  const point = map.positions.get(selected)!
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect))
    observer.observe(port.current!)
    return () => observer.disconnect()
  }, [])
  function locate() {
    const el = port.current!
    el.scrollLeft = (point.x + width / 2) * scale + 24 - el.clientWidth / 2
    el.scrollTop = point.y * scale + 24 - (el.clientHeight - 46) / 2
  }
  useLayoutEffect(locate, [point.x, point.y, scale, size.width, size.height, focusRequest])
  const edges = branches.map(branch => {
    const parent = branch.parent && map.positions.get(branch.parent)
    const from = parent ? { x: parent.x + width, y: parent.y } : map.workspace
    return { branch, d: connector(from, map.positions.get(branch)!) }
  })
  return <div className="project-map">
    <div ref={port} className="pm-viewport" role="region" aria-label="项目关系图"
      onPointerDown={event => {
        if (event.button || event.pointerType !== 'mouse' || (event.target as Element).closest('button')) return
        const el = event.currentTarget
        el.setPointerCapture(event.pointerId)
        drag.current = { x: event.clientX + el.scrollLeft, y: event.clientY + el.scrollTop }
      }}
      onPointerMove={event => {
        if (!drag.current) return
        event.currentTarget.scrollLeft = drag.current.x - event.clientX
        event.currentTarget.scrollTop = drag.current.y - event.clientY
      }}
      onLostPointerCapture={() => { drag.current = null }}>
      <div className="pm-bounds" style={{ width: map.width * scale, height: map.height * scale }}>
        <div className="pm-plane" style={{ width: map.width, height: map.height, transform: `scale(${scale})` }}>
          <svg aria-hidden width={map.width} height={map.height} fill="none">
            {edges.map(({ branch, d }) => <path key={branch.project.id} d={d} />)}
            {edges.filter(({ branch }) => path.has(branch)).map(({ branch, d }) =>
              <path key={branch.project.id} d={d} className="pm-trace" />)}
          </svg>
          <div className="pm-start" {...dropZone()} style={{ top: map.workspace.y, width: origin }}><Workflow size={17} />工作区</div>
          {branches.map(branch => {
            const { project, children, members, open } = branch
            const { x, y } = map.positions.get(branch)!
            const folded = !filtered && collapsed.has(project.id)
            const count = quick?.tasks.get(project.id)?.length ?? 0
            const Icon = children.length && !folded ? FolderOpen : Folder
            return <div className="pm-node" data-tone={branch.tone} key={project.id}
              style={{ left: x, top: y - height / 2, width, height }}>
              <button className="pm-select" aria-label={project.name} title={project.name} draggable={!!move}
                data-dragging={source === project.id} {...dropZone(branch)} onDragEnd={endMove}
                onDragStart={event => {
                  if (!move) return event.preventDefault()
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('application/x-sib-project', String(project.id))
                  startMove(project.id)
                }}
                aria-pressed={selected === branch} onClick={() => choose(branch)}>
                <span className="pm-name"><Icon size={18} /><strong className="truncate">{project.name}</strong>
                  {quick?.current === project.id && <MapPin className="pa-current" size={14} aria-label="当前项目" />}
                  {quick?.pins.has(project.id) && <Star className="pa-star" size={13} aria-label="常用项目" />}
                </span>
                <span className="pm-meta">
                  {quick ? <span className="pa-work" data-active={!!count}><ListTodo size={13} />待办 {count}</span> :
                    <><UsersRound size={13} />{members} 人</>}
                  <Bug size={13} />{project.workflow === 'kanban' ? '未发布' : '未关闭'} {open}
                </span>
              </button>
              {quick && <IconButton className="icon-btn pa-open" icon={ArrowUpRight} name={'进入 ' + project.name}
                onClick={() => quick.visit(project.id)} />}
              {!!children.length && !filtered && <IconButton name={(folded ? '展开 ' : '收起 ') + project.name}
                aria-expanded={!folded} icon={folded ? ChevronRight : ChevronLeft} onClick={() => toggle(branch)} />}
            </div>
          })}
        </div>
      </div>
    </div>
    <div className="pm-zoom">
      <IconButton icon={Minus} name="缩小" disabled={scale <= .3} onClick={() => setZoom(Math.max(.3, scale - .1))} />
      <button onClick={() => setZoom(1)} title="恢复原始比例">{Math.round(scale * 100)}%</button>
      <IconButton icon={Plus} name="放大" disabled={scale >= 1.6} onClick={() => setZoom(Math.min(1.6, scale + .1))} />
      <IconButton icon={Maximize} name="适应画布" disabled={!fit} onClick={() => setZoom('fit')} />
      <IconButton icon={LocateFixed} name="定位所选项目" onClick={locate} />
    </div>
  </div>
}
