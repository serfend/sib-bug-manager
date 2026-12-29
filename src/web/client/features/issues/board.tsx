import { useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { canMove, issueKey, modules, statesFor } from '../../../../shared/workspace.mjs'
import { canCollaborate } from '../../../../shared/permissions.mjs'
import { targets, useApp, type Filter, type Issue } from '../../core/workspace'
import { Priority, Status } from '../../ui/issue-fields'
import { Person } from '../../ui/people'
import { ModelCaption } from './product-model'
import { DuplicateMark } from './duplicate-merge'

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
  const states = statesFor(project.workflow)
  const editable = canCollaborate(user)
  const board = useRef<HTMLDivElement>(null)
  const search = useRef<{ filters: Filter; q: string; lane?: number }>({ filters, q })
  const [drag, start] = useState<Issue>()
  const [hover, over] = useState(-1)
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
    if (!canMove(current, s, user)) {
      toast('无法移至此状态，请检查处理流程和验收权限')
      return
    }
    const result = await change({ kind: 'edit', targets: targets([current]), fields: { state: s } })
    if (result === undefined || !board.current) return
    const moved = '已移至' + states[s]
    // A delayed response must not undo a new search or a newer filter selection.
    if (search.current.filters !== filters || search.current.q !== q) return toast(moved)
    if (filters.owner === 0 && s === 1) return toast(moved + '，已不符合负责人筛选')
    if (filters.state !== undefined) {
      search.current.lane = s
      clearState()
      return toast(moved + '，已清除状态筛选')
    }
    toast(moved)
  }
  return (
    <div className={states.length > 4 ? 'board workflow-board' : 'board'} ref={board}
      role="region" aria-label="缺陷看板" tabIndex={states.length > 4 ? 0 : undefined}>
      {states.map((label, s) => {
        const rows = items.filter((i) => i.state === s)
        const duplicates = rows.filter((i) => i.duplicateOf).length
        return (
          <section
            key={s}
            aria-label={label}
            className={
              editable && hover === s && current && current.state !== s
                ? canMove(current, s, user)
                  ? 'drop'
                  : 'blocked'
                : ''
            }
            onDragOver={(e) => {
              if (!editable || !drag) return
              e.preventDefault()
              over(s)
            }}
            onDrop={(e) => drop(e, s)}
          >
            <h3>
              <Status value={s} />
              {rows.length - duplicates}
              {!!duplicates && <small>另有重复 {duplicates}</small>}
            </h3>
            {rows.map((i) => (
              <button
                draggable={editable}
                onDragStart={(e) => {
                  if (!editable) return e.preventDefault()
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', String(i.id))
                  start(i)
                }}
                onDragEnd={() => {
                  start(undefined)
                  over(-1)
                }}
                data-review-id={i.id} data-review-column={s}
                onClick={() => open(i.id, { order: rows.map((row) => row.id), column: s })}
                key={i.id}
              >
                <span className="line">
                  {issueKey(i.id)}
                  <Priority value={i.priority} />
                </span>
                <strong><DuplicateMark issue={i} />{i.title}</strong>
                <ModelCaption value={i.productModel} />
                <span className="line">
                  <Person id={i.owner} size={21} />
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
