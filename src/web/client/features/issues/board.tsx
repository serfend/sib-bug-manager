import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { CircleCheck, Ban } from 'lucide-react'
import { issueKey, modules, moveBlocker, moveMessages, statesFor, transitionsFor } from '../../../../shared/workspace.mjs'
import { canWriteIssues } from '../../../../shared/permissions.mjs'
import { targets, useApp, type Filter, type Issue } from '../../core/workspace'
import { Priority, Status } from '../../ui/issue-fields'
import { IssueOwners } from '../../ui/people'
import { ModelCaption } from './product-model'
import { TicketIndicator, useTicketTime } from './ticket-progress'
import { DuplicateMark } from './duplicate-merge'

function navigateCards(event: KeyboardEvent<HTMLDivElement>) {
  const { key, target } = event
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing ||
      !(target instanceof HTMLButtonElement) || !target.hasAttribute('data-review-id')) return
  const lane = target.parentElement!
  let next: Element | null = null
  if (key === 'ArrowUp') next = target.previousElementSibling
  if (key === 'ArrowDown') next = target.nextElementSibling
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    // Skip empty lanes; variable card heights make row indexes unreliable.
    const sibling = key === 'ArrowLeft' ? 'previousElementSibling' : 'nextElementSibling'
    for (let column = lane[sibling]; column && !next; column = column[sibling]) {
      let closest = Infinity
      for (const card of column.querySelectorAll<HTMLButtonElement>('[data-review-id]')) {
        const distance = Math.abs(card.offsetTop - target.offsetTop)
        if (distance < closest) {
          next = card
          closest = distance
        }
      }
    }
  }
  if (!(next instanceof HTMLButtonElement)) return
  event.preventDefault()
  next.focus({ preventScroll: true })
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

export function Board({
  items,
  filters,
  q,
  clearState,
}: {
  items: Issue[]
  filters: Filter
  q: string
  clearState: () => void
}) {
  const { open, user, change, toast, project } = useApp()
  const now = useTicketTime()
  const states = statesFor(project.workflow)
  const editable = canWriteIssues(user, project.id)
  const board = useRef<HTMLDivElement>(null)
  const search = useRef<{ filters: Filter; q: string; lane?: number }>({ filters, q })
  const [drag, start] = useState<Issue>()
  const [hover, over] = useState(-1)
  const [landed, mark] = useState<{ id: number; lane: number }>()
  const current = drag && items.find((item) => item.id === drag.id && item.rev === drag.rev)
  useLayoutEffect(() => {
    const target = search.current.lane
    search.current = { filters, q }
    const el = board.current
    if (!el || el.scrollWidth <= el.clientWidth) return
    const state = filters.state ?? target ?? states.findIndex((_, s) => items.some((i) => i.state === s))
    const lane = el.children[Math.max(0, state)]
    if (lane) el.scrollLeft += lane.getBoundingClientRect().left - el.getBoundingClientRect().left
  }, [filters, q, states])
  async function drop(e: DragEvent, s: number) {
    e.preventDefault()
    start(undefined)
    over(-1)
    if (!editable || !drag || drag.state === s) return
    if (!current) {
      toast('缺陷已更新，请重新选择')
      return
    }
    const blocker = moveBlocker(current, s, user)
    if (blocker) {
      toast(moveMessages[blocker])
      return
    }
    const result = await change({ kind: 'edit', targets: targets([current]), fields: { state: s } })
    if (result === undefined || !board.current) return
    const moved = '已移至' + states[s]
    // A delayed response must not undo a new search or a newer filter selection.
    if (search.current.filters !== filters || search.current.q !== q) return toast(moved)
    if (filters.owner === 0 && s === 1) return toast(moved + '，已不符合负责人筛选')
    mark({ id: current.id, lane: s })
    if (filters.state !== undefined) {
      search.current.lane = s
      clearState()
      return toast(moved + '，已清除状态筛选')
    }
    toast(moved)
  }
  return (
    <div className={states.length > 4 ? 'board workflow-board' : 'board'} ref={board}
      onKeyDown={navigateCards}
      role="region" aria-label="缺陷看板" tabIndex={states.length > 4 ? 0 : undefined}>
      {states.map((label, s) => {
        const rows = items.filter((i) => i.state === s)
        const duplicates = rows.filter((i) => i.duplicateOf).length
        const destination = current && current.state !== s
        const blocker = destination ? moveBlocker(current, s, user) : undefined
        const allowed = destination && !blocker
        return (
          <section
            key={s}
            aria-label={label}
            className={destination && hover === s ? allowed ? 'drop' : 'blocked' : ''}
            data-allowed={destination ? allowed : undefined}
            onDragOver={(e) => {
              if (!editable || !drag) return
              e.preventDefault()
              over(s)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) over(-1)
            }}
            onDrop={(e) => drop(e, s)}
          >
            <h3>
              <Status value={s} />
              {rows.length - duplicates}
              {!!duplicates && <small>另有重复 {duplicates}</small>}
              {destination && (allowed
                ? <CircleCheck size={16} aria-label="可移入" />
                : <Ban size={16} aria-label="不可移入" />)}
            </h3>
            {blocker === 'plan' && <small>{moveMessages.plan}</small>}
            {rows.map((i) => (
              <button
                draggable={editable && transitionsFor(i.workflow)[i.state].some((next) => {
                  const blocker = moveBlocker(i, next, user)
                  return !blocker || blocker === 'plan'
                })}
                onDragStart={(e) => {
                  if (!e.currentTarget.draggable) return e.preventDefault()
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', String(i.id))
                  mark(undefined)
                  start(i)
                }}
                onDragEnd={() => {
                  start(undefined)
                  over(-1)
                }}
                data-review-id={i.id} data-review-column={s}
                data-dragging={drag?.id === i.id || undefined}
                data-landed={(landed?.id === i.id && landed.lane === s) || undefined}
                onClick={() => open(i.id, { order: rows.map((row) => row.id), column: s })}
                key={i.id}
              >
                <span className="line">
                  {issueKey(i.id)}
                  <Priority value={i.priority} />
                </span>
                <strong><DuplicateMark issue={i} />{i.title}</strong>
                <ModelCaption value={i.productModel} />
                <TicketIndicator issue={i} boardTime={now} />
                <span className="line">
                  <IssueOwners issue={i} size={21} />
                  {modules[i.module]}
                </span>
              </button>
            ))}
            {!rows.length && <div className="empty">暂无缺陷</div>}
          </section>
        )
      })}
    </div>
  )
}
