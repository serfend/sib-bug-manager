import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CircleCheck, CircleDashed, Copy, Ellipsis, ListChecks, ListMinus, Reply, RotateCcw, Star, StarOff, Trash2, Undo2,
} from 'lucide-react'
import { recallWindow } from '../../../../shared/chat-content.mjs'
import type { MessageMark, MessageState } from '../../../../shared/chat-types'
import { useApp } from '../../core/workspace'
import { MenuItem, Modal, Popup } from '../../ui/controls'
import type { ChatMessage, ThreadProps } from './chat-model'
import { copyChatText } from './clipboard'

export function MessageLabels({ featured, todo, toggle }: MessageState & { toggle?: () => void }) {
  if (!featured && !todo) return null
  const done = todo === 'done'
  const label = done ? <><CircleCheck size={14} />已完成</> : <><CircleDashed size={14} />待办</>
  const action = done ? '重新打开待办' : '完成待办'
  return <span className="message-labels">
    {featured && <span className="message-featured"><Star size={13} fill="currentColor" />精华</span>}
    {todo && (toggle ?
      <button data-todo={todo} title={action} aria-label={action} onClick={toggle}>{label}</button> :
      <span data-todo={todo}>{label}</span>)}
  </span>
}

export type MessageTools = Pick<ThreadProps, 'mark' | 'remove'> & {
  select: (id: number) => void
  quote?: () => void
  recall?: ThreadProps['recall']
}

export function MessageActions({ message, quote, recall, remove, mark, select }: MessageTools & { message: ChatMessage }) {
  const { toast } = useApp()
  const { id, text, featured, todo, recalled } = message
  const [confirm, ask] = useState(false)
  const [busy, wait] = useState(false)
  async function run(action: () => Promise<void>) {
    if (busy) return
    wait(true)
    try {
      await action()
    } catch (error) {
      toast(error instanceof Error ? error.message : '消息操作失败')
    } finally { wait(false) }
  }
  async function copy() {
    try {
      await copyChatText(text)
      toast('已复制消息')
    } catch { toast('无法写入剪贴板，请手动复制') }
  }
  const change = (value: MessageMark) => mark && run(() => mark(id, value))
  const toggle = () => change({ todo: todo === 'done' ? 'todo' : 'done' })
  return <>
    <Popup name="消息操作" tip="消息操作" className="icon-btn thread-actions" wide={166}
      disabled={busy} trigger={<Ellipsis size={17} />}>
      {(close) => <>
        {!recalled && <>
          {quote && <MenuItem onClick={() => { close(); quote() }}><Reply size={15} />引用回复</MenuItem>}
          {text && <MenuItem onClick={() => { close(); void copy() }}><Copy size={15} />复制文本</MenuItem>}
          {mark && <>
            <MenuItem onClick={() => { close(); void change({ featured: !featured }) }}>
              {featured ? <><StarOff size={15} />取消精华</> : <><Star size={15} />设为精华消息</>}
            </MenuItem>
            {todo && <MenuItem onClick={() => { close(); void toggle() }}>
              {todo === 'done' ? <><RotateCcw size={15} />重新打开待办</> : <><CircleCheck size={15} />完成待办</>}
            </MenuItem>}
            <MenuItem onClick={() => { close(); void change({ todo: todo ? null : 'todo' }) }}>
              {todo ? <><ListMinus size={15} />取消待办</> : <><CircleDashed size={15} />设为待办消息</>}
            </MenuItem>
          </>}
        </>}
        <MenuItem onClick={() => { close(); select(id) }}><ListChecks size={15} />多选</MenuItem>
        {!recalled && recall && Date.now() - message.created < recallWindow && <MenuItem onClick={() => {
            close()
            void run(() => recall(id))
        }}><Undo2 size={15} />撤回消息</MenuItem>}
        <button className="menu-item message-delete" onClick={() => { close(); ask(true) }}>
          <Trash2 size={15} />删除消息
        </button>
      </>}
    </Popup>
    {!recalled && <MessageLabels featured={featured} todo={todo} toggle={mark ? toggle : undefined} />}
    {confirm && createPortal(<Modal small title="删除消息" close={() => !busy && ask(false)} footer={<>
      <button className="btn" disabled={busy} onClick={() => ask(false)}>取消</button>
      <button className="btn message-delete" disabled={busy} onClick={() => run(async () => {
        await remove(id)
        ask(false)
      })}>确认删除</button>
    </>}>
      <p>这条消息将从你的聊天记录中删除，无法恢复。其他成员的记录不受影响。</p>
    </Modal>, document.body)}
  </>
}
