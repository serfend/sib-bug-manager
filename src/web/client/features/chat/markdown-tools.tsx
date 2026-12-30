import {
  Bold, Code, CodeXml, Eye, Heading2, Italic, Link, List, ListOrdered, Pencil, Quote, Strikethrough, type LucideIcon,
} from 'lucide-react'
import { TextSelection } from 'prosemirror-state'
import { closeHistory } from 'prosemirror-history'
import type { EditorView } from 'prosemirror-view'
import { IconButton } from '../../ui/controls'

type Format = { name: string; icon: LucideIcon; open: string; close?: string; block?: boolean; shortcut?: string }
const formats: Format[] = [
  { name: '标题', icon: Heading2, open: '## ' },
  { name: '加粗', icon: Bold, open: '**', close: '**', shortcut: 'b' },
  { name: '斜体', icon: Italic, open: '*', close: '*', shortcut: 'i' },
  { name: '删除线', icon: Strikethrough, open: '~~', close: '~~' },
  { name: '引用', icon: Quote, open: '> ' },
  { name: '无序列表', icon: List, open: '- ' },
  { name: '有序列表', icon: ListOrdered, open: '1. ' },
  { name: '行内代码', icon: Code, open: '`', close: '`' },
  { name: '代码块', icon: CodeXml, open: '```\n', close: '\n```', block: true },
  { name: '链接', icon: Link, open: '[', close: '](https://)', shortcut: 'k' },
]

export function markdownShortcut(view: EditorView, event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false
  const key = event.key.toLowerCase()
  const format = formats.find(item => item.shortcut === key)
  if (!format) return false
  if (!event.repeat) apply(view, format)
  return true
}

function apply(view: EditorView, { open, close, block }: Format) {
  const { selection: { from, to }, doc, tr } = view.state
  // A file occupies exactly one editor position. Insert delimiters without
  // replacing the selection so mixed content survives formatting and undo.
  const body = doc.firstChild!.textBetween(0, doc.firstChild!.content.size, '', '\uFFFC')
  if (!close) {
    const first = body.slice(0, from - 1).lastIndexOf('\n') + 1
    const starts = [first]
    for (let i = first; i < to - 2; i++) if (body[i] === '\n') starts.push(i + 1)
    for (let i = starts.length - 1; i >= 0; i--) {
      tr.insertText(open === '1. ' ? (i + 1) + '. ' : open, starts[i] + 1)
    }
  } else {
    if (block && from > 1 && body[from - 2] !== '\n') open = '\n' + open
    if (block && to <= body.length && body[to - 1] !== '\n') close += '\n'
    tr.insertText(close, to).insertText(open, from)
    const start = from + open.length, end = to + open.length
    tr.setSelection(open === '[' && from !== to
      ? TextSelection.create(tr.doc, end + 2, end + close.length - 1)
      : TextSelection.create(tr.doc, start, end))
  }
  view.dispatch(closeHistory(tr).scrollIntoView())
  view.focus()
}

export function MarkdownTools({ editor, preview, toggle, busy }: {
  editor: React.RefObject<EditorView | null>; preview: boolean; toggle: () => void; busy?: boolean
}) {
  return <div className="thread-formats" role="group" aria-label="Markdown 格式">
    {formats.map((format) => <IconButton key={format.name} name={format.name} icon={format.icon}
      disabled={busy || preview} onMouseDown={(e) => e.preventDefault()}
      onClick={() => { if (editor.current) apply(editor.current, format) }} />)}
    <span className="grow" />
    <IconButton name={preview ? '继续编辑' : '预览排版'} icon={preview ? Pencil : Eye}
      aria-pressed={preview} disabled={busy} onClick={toggle} />
  </div>
}
