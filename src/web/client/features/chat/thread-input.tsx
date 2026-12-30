import { useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { FileText, X } from 'lucide-react'
import { Fragment, Schema, Slice, type Node } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import { closeHistory, history, redo, undo } from 'prosemirror-history'
import { keydownHandler } from 'prosemirror-keymap'
import { chatLimits, chatParts, inlineImage } from '../../../../shared/chat-content.mjs'
import { appendMention, mentionRanges } from '../../../../shared/mentions.mjs'
import { MentionNames } from './member-actions'
import { markdownShortcut } from './markdown-tools'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import type { Outgoing } from './chat-model'
import { freshId, type useThreadDraft } from './thread-draft'
import { fileSize, Preview } from './thread-media'
import 'prosemirror-view/style/prosemirror.css'

const supported = /\.(png|jpe?g|gif|bmp|webp|txt|log|csv|tsv|json|xml|md|pdf|docx?|xlsx?|pptx?|zip|7z|rar|tar|gz|mp4|mov|wav|mp3|bin|hex)$/i

// A single preformatted text block keeps explicit line breaks and spaces.
// Attachments are atomic file references, never pasted HTML or remote URLs.
const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: { content: 'inline*', code: true, toDOM: () => ['p', 0], parseDOM: [{ tag: 'p' }] },
    text: { group: 'inline' },
    attachment: {
      group: 'inline', inline: true, draggable: true, attrs: { id: {}, file: {} },
      toDOM: (node) => ['span', node.attrs.file.name], leafText: (node) => node.attrs.file.name,
    },
  },
})

const attachmentNode = (file: File) => schema.node('attachment', { id: freshId(), file })
const draftMime = 'application/x-sib-chat-selection'

const draftShortcut = keydownHandler({
  'Mod-z': undo, 'Shift-Mod-z': redo, 'Mod-y': redo,
  'Mod-a': ({ doc, tr }, dispatch) => {
    dispatch?.(tr.setSelection(TextSelection.create(doc, 1, doc.content.size - 1)))
    return true
  },
})

function initialState({ text, attachments }: Outgoing) {
  const content = chatParts(text, attachments).map((part) =>
    typeof part === 'string' ? schema.text(part) : attachmentNode(part.file))
  const doc = schema.node('doc', null, schema.node('paragraph', null, content))
  return EditorState.create({ doc, selection: TextSelection.atEnd(doc), plugins: [history()] })
}

function readContent(doc: Node) {
  let text = ''
  const attachments: NonNullable<Outgoing['attachments']> = []
  doc.firstChild!.forEach((node) => {
    if (node.isText) text += node.text
    else attachments.push({ offset: text.length, file: node.attrs.file })
  })
  return { text, attachments }
}

function limitError({ text, attachments }: ReturnType<typeof readContent>) {
  if (text.length > chatLimits.text) return '消息不能超过 4000 字'
  if (attachments.length > chatLimits.attachments) return '一条消息最多添加 10 个附件'
  if (attachments.filter((item) => inlineImage(item.file.name)).length > chatLimits.images) return '一条消息最多插入 9 张图片'
  if (attachments.reduce((bytes, item) => bytes + item.file.size, 0) > chatLimits.bytes)
    return '图片和附件合计不能超过 10 MB'
}

type AttachmentMount = { dom: HTMLElement; file: File; remove: () => void; id: string }

export function DraftAttachment({ file, remove, busy }: { file: File; remove?: () => void; busy?: boolean }) {
  const [url, setUrl] = useState('')
  const [opened, open] = useState(false)
  useLayoutEffect(() => {
    if (!inlineImage(file.name)) return
    const src = URL.createObjectURL(file)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [file])
  if (!inlineImage(file.name)) return <>
    <FileText size={19} />
    <span className="grow truncate" title={file.name}>{file.name}<small>{fileSize(file.size)}</small></span>
    {remove && <IconButton name="移除附件" icon={X} disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={remove} />}
  </>
  return <>
    {url && <img src={url} alt={file.name} title={'预览 ' + file.name} draggable={false}
      onClick={() => open(true)} />}
    {remove && <IconButton name="移除图片" icon={X} disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={remove} />}
    {opened && <Preview url={url} name={file.name} close={() => open(false)} />}
  </>
}

export function useThreadInput(editor: RefObject<EditorView | null>, state: ReturnType<typeof useThreadDraft>,
  send: () => void) {
  const { toast } = useApp()
  const { draft, update } = state
  const names = useContext(MentionNames)
  const host = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const copied = useRef<{ id: string; nodes: readonly Node[] } | null>(null)
  const [mounts, setMounts] = useState<AttachmentMount[]>([])

  function attach(files: FileList, point?: { left: number; top: number }) {
    const view = editor.current
    if (!view || !files.length || draft.busy) return
    const items = Array.from(files)
    if (items.some((item) => !item.size)) return toast('不能添加空文件')
    if (items.some((item) => !supported.test(item.name))) return toast('不支持此文件类型')
    const tr = view.state.tr
    const pos = point && view.posAtCoords(point)?.pos
    if (pos !== undefined) tr.setSelection(TextSelection.near(tr.doc.resolve(pos)))
    tr.replaceSelection(new Slice(Fragment.fromArray(items.map(attachmentNode)), 0, 0))
    view.dispatch(tr.setMeta('uiEvent', 'paste').scrollIntoView())
    view.focus()
  }

  function insert(value: string, mention = false) {
    const view = editor.current
    if (!view || draft.busy) return
    const { $from } = view.state.selection
    const before = $from.parent.textBetween(0, $from.parentOffset, '', ' ')
    const text = mention ? appendMention(before, value).slice(before.length) : value
    view.dispatch(view.state.tr.insertText(text).scrollIntoView())
    view.focus()
  }

  const current = useRef({ draft, send, toast, attach })
  useLayoutEffect(() => { current.current = { draft, send, toast, attach } })

  useLayoutEffect(() => {
    function copySelection(view: EditorView, event: ClipboardEvent) {
      const data = event.clipboardData
      const { doc, selection: { from, to } } = view.state
      if (!data || from === to || (event.type === 'cut' && !view.editable)) return false
      const nodes = doc.slice(from, to).content.content
      copied.current = null
      if (!nodes.some(node => node.type === schema.nodes.attachment)) return false
      // Keep File objects local to this draft. Other applications get plain text and filenames.
      const id = freshId()
      data.setData('text/plain', doc.textBetween(from, to))
      data.setData(draftMime, id)
      copied.current = { id, nodes }
      event.preventDefault()
      if (event.type === 'cut') view.dispatch(view.state.tr.deleteSelection().setMeta('uiEvent', 'cut').scrollIntoView())
      return true
    }

    function paste(event: ClipboardEvent) {
      const data = event.clipboardData
      if (!data || event.defaultPrevented || !view.editable) return false
      event.preventDefault()
      const local = copied.current
      if (local && data.getData(draftMime) === local.id) {
        const nodes = local.nodes.map(node => node.isText ? node : attachmentNode(node.attrs.file))
        const tr = view.state.tr.replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0))
        view.dispatch(tr.setMeta('uiEvent', 'paste').scrollIntoView())
        view.focus()
      } else if (data.files.length) current.current.attach(data.files)
      else {
        const text = (data.getData('text/plain') || data.getData('text/uri-list')).replace(/\r\n?/g, '\n')
        if (text) {
          view.dispatch(view.state.tr.insertText(text).setMeta('uiEvent', 'paste').scrollIntoView())
          view.focus()
        }
      }
      return true
    }

    const view = new EditorView(host.current, {
      state: initialState(current.current.draft),
      attributes: { role: 'textbox', 'aria-label': '输入消息', 'aria-multiline': 'true', dir: 'auto' },
      nodeViews: {
        attachment(node, view, getPos) {
          const dom = document.createElement('span')
          dom.className = inlineImage(node.attrs.file.name) ? 'thread-draft-image' : 'thread-draft-file'
          function remove() {
            const pos = getPos()
            if (pos === undefined || !view.editable) return
            view.dispatch(view.state.tr.delete(pos, pos + 1).scrollIntoView())
            view.focus()
          }
          setMounts((list) => [...list, { dom, file: node.attrs.file, id: node.attrs.id, remove }])
          return {
            dom,
            stopEvent: (e) => e.target instanceof Element && !!e.target.closest('button'),
            destroy: () => setMounts((list) => list.filter((mount) => mount.dom !== dom)),
          }
        },
      },
      dispatchTransaction(tr) {
        const { draft, toast } = current.current
        let separate = false
        if (tr.docChanged) {
          const content = readContent(tr.doc)
          const error = limitError(content)
          if (error) toast(error)
          if (draft.busy || error) return view.updateState(view.state)
          separate = content.attachments.length !== (draft.attachments?.length ?? 0) ||
            ['paste', 'cut'].includes(tr.getMeta('uiEvent'))
          update(content)
        }
        // A single undo should never remove typing on either side of a paste or cut.
        const next = view.state.apply(separate ? closeHistory(tr) : tr)
        view.updateState(separate ? next.apply(closeHistory(next.tr)) : next)
      },
      handleDOMEvents: {
        copy: copySelection,
        cut: copySelection,
        paste: (_view, event) => paste(event),
        drop(_view, event) {
          // Let the enclosing composer handle files dropped anywhere in it.
          if (!event.dataTransfer?.files.length) return false
          event.preventDefault()
          return true
        },
        beforeinput(view, event) {
          if (!['insertParagraph', 'insertLineBreak'].includes(event.inputType) || event.isComposing) return false
          event.preventDefault()
          view.dispatch(view.state.tr.insertText('\n').scrollIntoView())
          return true
        },
      },
      handleKeyDown(view, event) {
        if (event.isComposing || !view.editable) return false
        if (draftShortcut(view, event) || markdownShortcut(view, event)) return true
        if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'Home' || event.key === 'End')) {
          const { doc, selection, tr } = view.state
          const pos = event.key === 'Home' ? 1 : doc.content.size - 1
          view.dispatch(tr.setSelection(TextSelection.create(doc, event.shiftKey ? selection.anchor : pos, pos)).scrollIntoView())
          return true
        }
        if ((event.key === 'Backspace' || event.key === 'Delete') && !view.state.selection.empty) {
          view.dispatch(view.state.tr.deleteSelection().scrollIntoView())
          return true
        }
        if (event.key !== 'Enter') return false
        if (event.shiftKey || event.altKey || (matchMedia('(pointer: coarse)').matches && !event.ctrlKey && !event.metaKey))
          view.dispatch(view.state.tr.insertText('\n').scrollIntoView())
        else if (!event.repeat) current.current.send()
        return true
      },
    })
    editor.current = view
    // A room click leaves focus on the room button. Only the visible composer
    // may pick up otherwise unhandled commands, never another field or overlay.
    const floating = view.dom.closest('.chat-window')
    function canRedirect(event: Event) {
      const target = event.target
      if (event.defaultPrevented || !view.editable || view.composing || document.hidden) return false
      if (floating && (!(target instanceof HTMLElement) || !floating.contains(target))) return false
      if (target !== document && target !== document.body) {
        if (!(target instanceof HTMLElement) || target.isContentEditable || view.dom.contains(target) ||
          target.closest('input, textarea, select, [role="textbox"]')) return false
        if (!floating && !target.closest('.chat-layout, #workspace-nav [aria-current="page"]')) return false
      }
      return view.dom.getClientRects().length > 0 &&
        !document.querySelector('[role="dialog"], [role="menu"], dialog:modal, .show-nav')
    }
    function onPaste(event: ClipboardEvent) {
      if (canRedirect(event)) paste(event)
    }
    function onKey(event: KeyboardEvent) {
      if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || !canRedirect(event)) return
      // Let the browser deliver the actual clipboard payload, including files.
      if (event.key.toLowerCase() === 'v') view.focus()
      else if (document.getSelection()?.isCollapsed && draftShortcut(view, event)) {
        event.preventDefault()
        view.focus()
      }
    }
    document.addEventListener('paste', onPaste)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('paste', onPaste)
      document.removeEventListener('keydown', onKey)
      editor.current = null
      view.destroy()
    }
  }, [editor, update])

  useLayoutEffect(() => {
    editor.current?.setProps({
      decorations({ doc }) {
        if (!names.length) return DecorationSet.empty
        const marks: Decoration[] = []
        doc.descendants((node, pos) => {
          if (node.text) for (const { start, end } of mentionRanges(node.text, names)) {
            marks.push(Decoration.inline(pos + start, pos + end, { class: 'chat-mention' }))
          }
        })
        return DecorationSet.create(doc, marks)
      },
    })
  }, [editor, names])

  useLayoutEffect(() => {
    const view = editor.current!
    if (draft.busy) restoreFocus.current = view.hasFocus()
    view.setProps({ editable: () => !draft.busy })
    if (draft.busy) return
    // Clear undo history on successful delivery, not on a failed attempt.
    const latest = current.current.draft
    if (!latest.error && !latest.text && !latest.attachments?.length) {
      copied.current = null
      view.updateState(initialState(latest))
    }
    if (restoreFocus.current && document.activeElement === document.body) view.focus()
    restoreFocus.current = false
  }, [editor, draft.busy])

  const input = <>
    <div className="thread-input" ref={host} data-empty={!draft.text && !draft.attachments?.length} />
    {mounts.map((mount) => createPortal(<DraftAttachment {...mount} busy={draft.busy} />, mount.dom, mount.id))}
  </>
  return { input, attach, insert }
}
