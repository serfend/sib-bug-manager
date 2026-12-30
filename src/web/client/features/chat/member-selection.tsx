import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { AtSign, ChevronUp, Copy, ListChecks } from 'lucide-react'
import { groupManager } from '../../../../shared/chat-members.mjs'
import { useApp, type Member } from '../../core/workspace'
import { useLayer } from '../../ui/controls'
import type { ChatRoom } from './chat-model'
import { ChatMenu, useChatMenu } from './chat-menu'
import { copyChatText } from './clipboard'
import { useMemberOperations } from './member-actions'
import './member-selection.css'

export function useMemberSelection(room: ChatRoom, group: Member[], visible: Member[], filtered: boolean) {
  const { user, toast } = useApp()
  const [ids, setIds] = useState<Set<number>>()
  const last = useRef<number | undefined>(undefined)
  const panel = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const { anchor, trigger, close } = useChatMenu()
  const selected = group.filter(m => ids?.has(m.id))
  const choices = visible.filter(m => m.id !== user.id).map(m => m.id)
  const checked = choices.filter(id => ids?.has(id)).length
  const all = !!checked && checked === choices.length
  // A search hides rows without deselecting them. A roster change really removes them.
  if (ids && selected.length !== ids.size) setIds(new Set(selected.map(m => m.id)))

  function exit() {
    close()
    setIds(undefined)
  }
  useLayer(panel, !!ids, exit, toggle, false)
  const { items, mention } = useMemberOperations(selected, close, exit)
  const canManage = mention && groupManager(room, user)

  function start(id?: number) {
    last.current = id
    setIds(new Set(id ? [id] : []))
  }
  function mark(targets: number[], enabled: boolean) {
    const next = new Set(ids)
    for (const id of targets) {
      if (enabled) next.add(id)
      else next.delete(id)
    }
    setIds(next)
  }
  function checkbox(id: number) {
    const addToMenu = () => { if (!ids?.has(id)) mark([id], true) }
    return {
      role: 'checkbox',
      'aria-checked': !!ids?.has(id),
      'aria-haspopup': 'menu' as const,
      disabled: id === user.id,
      onClick(event: MouseEvent<HTMLButtonElement>) {
        const from = event.shiftKey && last.current ? choices.indexOf(last.current) : -1
        const to = choices.indexOf(id)
        const range = from < 0 ? [id] : choices.slice(Math.min(from, to), Math.max(from, to) + 1)
        mark(range, !ids?.has(id))
        last.current = id
      },
      onContextMenu(event: MouseEvent<HTMLButtonElement>) {
        addToMenu()
        trigger.onContextMenu(event)
      },
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        trigger.onKeyDown(event)
        if (event.defaultPrevented) addToMenu()
      },
    }
  }
  function mentionAll() {
    close()
    mention?.(selected.map(m => room.cards?.[m.id] || m.name).join(' @'))
  }
  async function copy() {
    close()
    try {
      await copyChatText(selected.map(m => m.name).join('、'))
      toast('已复制 ' + selected.length + ' 人的姓名')
    } catch {
      toast('无法写入剪贴板，请手动复制')
    }
  }

  const menu = !!anchor && selected.length > 0
  const context = anchor?.button.getAttribute('role') === 'checkbox'
  return {
    panel, start, checkbox, active: !!ids,
    toggle: <button className="chat-batch-toggle" ref={toggle} disabled={!ids && group.length < 2}
      onClick={() => ids ? exit() : start()}>
      {ids ? '取消多选' : <><ListChecks size={16} />多选</>}
    </button>,
    summary: ids && <div className="chat-batch-count">
      <label>
        <input type="checkbox" checked={all} disabled={!choices.length}
          ref={el => { if (el) el.indeterminate = checked > 0 && !all }}
          onChange={() => { last.current = undefined; mark(choices, !all) }} />
        {filtered ? '全选搜索结果' : '全选'}
      </label>
      <span role="status">已选 <strong>{selected.length}</strong> 人</span>
      <button className="link" disabled={!selected.length} onClick={() => start()}>清空</button>
    </div>,
    toolbar: ids && <div className="chat-batch-bar">
      {mention && <button disabled={!selected.length} onClick={mentionAll}><AtSign size={16} />提及</button>}
      <button disabled={!selected.length} onClick={copy}><Copy size={15} />复制姓名</button>
      {canManage && <button className="btn primary" {...trigger} aria-haspopup="menu"
        disabled={!items.length} title={selected.length && !items.length ? '无权管理所选成员' : undefined}>
        批量管理<ChevronUp size={15} />
      </button>}
      {menu && <ChatMenu role="menu" name="已选成员操作" anchor={anchor} close={close} align="right"
        className="chat-member-menu chat-batch-menu" width={220}>
        {context && <>
          {mention && <button className="menu-item" role="menuitem" onClick={mentionAll}>
            <AtSign size={16} />提及成员
          </button>}
          <button className="menu-item" role="menuitem" onClick={copy}><Copy size={16} />复制姓名</button>
          {!!items.length && <hr />}
        </>}
        {items}
      </ChatMenu>}
    </div>,
  }
}
