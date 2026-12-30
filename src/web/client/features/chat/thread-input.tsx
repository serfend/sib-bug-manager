import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Fragment, Schema, Slice, type Node } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { closeHistory, history, redo, undo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { chatLimits, chatParts } from '../../../../shared/chat-content.mjs'
import { appendMention } from '../../../../shared/mentions.mjs'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import type { Outgoing } from './chat-model'
import { freshId, type useThreadDraft } from './thread-draft'
import { Preview } from './thread-media'
import 'prosemirror-view/style/prosemirror.css'

const supported = /\.(png|jpe?g|gif|bmp|webp|txt|log|csv|tsv|json|xml|md|pdf|docx?|xlsx?|pptx?|zip|7z|rar|tar|gz|mp4|mov|wav|mp3|bin|hex)$/i
const inline = (file: File) => /\.(png|jpe?g)$/i.test(file.name)

// A single preformatted text block keeps explicit line breaks and spaces.
// Images are atomic file references, never pasted HTML or remote URLs.
const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: { content: 'inline*', code: true, toDOM: () => ['p', 0], parseDOM: [{ tag: 'p' }] },
    text: { group: 'inline' },
    image: {
      group: 'inline', inline: true, draggable: true, attrs: { id: {}, file: {} },
      toDOM: () => ['span', '[图片]'], leafText: () => '[图片]',
    },
  },
})

const imageNode = (file: File) => schema.node('image', { id: freshId(), file })

function initialState({ text, images }: Outgoing) {
  const content = chatParts(text, images).map((part) =>
    typeof part === 'string' ? schema.text(part) : imageNode(part.file))
  const doc = schema.node('doc', null, schema.node('paragraph', null, content))
  return EditorState.create({
    doc, selection: TextSelection.atEnd(doc),
    plugins: [history(), keymap({
      'Mod-z': undo, 'Shift-Mod-z': redo, 'Mod-y': redo,
      'Mod-a': ({ doc, tr }, dispatch) => {
        dispatch?.(tr.setSelection(TextSelection.create(doc, 1, doc.content.size - 1)))
        return true
      },
    })],
  })
}

function readContent(doc: Node) {
  let text = ''
  const images: NonNullable<Outgoing['images']> = []
  doc.firstChild!.forEach((node) => {
    if (node.isText) text += node.text
    else images.push({ offset: text.length, file: node.attrs.file })
  })
  return { text, images }
}

function limitError({ text, images }: ReturnType<typeof readContent>, file?: File) {
  if (text.length > chatLimits.text) return '消息不能超过 4000 字'
  if (images.length > chatLimits.images) return '一条消息最多插入 ' + chatLimits.images + ' 张图片'
  if (images.reduce((bytes, image) => bytes + image.file.size, file?.size ?? 0) > chatLimits.bytes)
    return '图片和附件合计不能超过 10 MB'
}

type ImageMount = { dom: HTMLElement; file: File; remove: () => void; id: string }

function DraftImage({ file, remove, busy }: ImageMount & { busy?: boolean }) {
  const [url, setUrl] = useState('')
  const [opened, open] = useState(false)
  useLayoutEffect(() => {
    const src = URL.createObjectURL(file)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [file])
  return <>
    {url && <img src={url} alt={file.name} title={'预览 ' + file.name} draggable={false}
      onClick={() => open(true)} />}
    <IconButton name="移除图片" icon={X} disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={remove} />
    {opened && <Preview url={url} name={file.name} close={() => open(false)} />}
  </>
}

export function useThreadInput(editor: RefObject<EditorView | null>, state: ReturnType<typeof useThreadDraft>,
  send: () => void) {
  const { toast } = useApp()
  const { draft, update } = state
  const host = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const [mounts, setMounts] = useState<ImageMount[]>([])

  function attach(files: FileList, point?: { left: number; top: number }) {
    const view = editor.current
    if (!view || !files.length || draft.busy) return
    const items = Array.from(files)
    if (items.some((item) => !item.size)) return toast('不能添加空文件')
    if (items.some((item) => !supported.test(item.name))) return toast('不支持此文件类型')
    const other = items.filter((item) => !inline(item))
    if (other.length > 1 || (other.length && draft.file)) return toast('一条消息只能添加一个普通附件')
    const images = items.filter(inline)
    const tr = view.state.tr
    if (images.length) {
      const pos = point && view.posAtCoords(point)?.pos
      if (pos !== undefined) tr.setSelection(TextSelection.near(tr.doc.resolve(pos)))
      tr.replaceSelection(new Slice(Fragment.fromArray(images.map(imageNode)), 0, 0))
    }
    const error = limitError(readContent(tr.doc), other[0] || draft.file)
    if (error) return toast(error)
    if (images.length) view.dispatch(tr.scrollIntoView())
    if (other.length) update({ file: other[0] })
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
    const view = new EditorView(host.current, {
      state: initialState(current.current.draft),
      attributes: { role: 'textbox', 'aria-label': '输入消息', 'aria-multiline': 'true', dir: 'auto' },
      nodeViews: {
        image(node, view, getPos) {
          const dom = document.createElement('span')
          dom.className = 'thread-draft-image'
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
        let imageEdit = false
        if (tr.docChanged) {
          const content = readContent(tr.doc)
          const error = limitError(content, draft.file)
          if (error) toast(error)
          if (draft.busy || error) return view.updateState(view.state)
          imageEdit = content.images.length !== (draft.images?.length ?? 0)
          update(content)
        }
        // Keep an image insertion/deletion separate from fast adjacent typing.
        const next = view.state.apply(imageEdit ? closeHistory(tr) : tr)
        view.updateState(imageEdit ? next.apply(closeHistory(next.tr)) : next)
      },
      handleDOMEvents: {
        paste(view, event) {
          if (!event.clipboardData) return false
          event.preventDefault()
          const { files } = event.clipboardData
          const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
          if (files.length) current.current.attach(files)
          else if (text) view.dispatch(view.state.tr.insertText(text).scrollIntoView())
          return true
        },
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
        if (event.isComposing) return false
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
    return () => {
      editor.current = null
      view.destroy()
    }
  }, [editor, update])

  useLayoutEffect(() => {
    const view = editor.current!
    if (draft.busy) restoreFocus.current = view.hasFocus()
    view.setProps({ editable: () => !draft.busy })
    if (draft.busy) return
    // Clear undo history on successful delivery, not on a failed attempt.
    const latest = current.current.draft
    if (!latest.error && !latest.text && !latest.images?.length) view.updateState(initialState(latest))
    if (restoreFocus.current && document.activeElement === document.body) view.focus()
    restoreFocus.current = false
  }, [editor, draft.busy])

  const input = <>
    <div className="thread-input" ref={host} data-empty={!draft.text && !draft.images?.length} />
    {mounts.map((mount) => createPortal(<DraftImage {...mount} busy={draft.busy} />, mount.dom, mount.id))}
  </>
  return { input, attach, insert }
}
