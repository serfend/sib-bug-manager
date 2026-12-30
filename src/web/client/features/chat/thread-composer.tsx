import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  AtSign, Bug, CircleAlert, FileText, ImagePlus, LoaderCircle, Paperclip, Reply, RotateCw, Search, Send, Smile, X,
} from 'lucide-react'
import { isAttachmentImage } from '../../../../shared/attachments.mjs'
import { appendMention } from '../../../../shared/mentions.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Popup } from '../../ui/controls'
import { Status } from '../../ui/issue-fields'
import { MemberMenu } from '../../ui/member-picker'
import type { ChatMessage, ThreadProps } from './chat-model'
import type { useThreadDraft } from './thread-draft'
import { fileSize } from './thread-media'

const faces = [
  0x1f600, 0x1f604, 0x1f606, 0x1f602, 0x1f605, 0x1f914, 0x1f609, 0x1f60e,
  0x1f60a, 0x1f60d, 0x1f973, 0x1f607, 0x1f62e, 0x1f62d, 0x1f923, 0x1f644,
  0x1f44d, 0x1f44f, 0x1f44c, 0x1f44b, 0x1f64f, 0x1f4aa, 0x1f91d, 0x1f64c,
  0x1f389, 0x1f680, 0x1f4af, 0x1f525, 0x1f4a1, 0x1f440, 0x2705, 0x2615,
]
const supported = /\.(png|jpe?g|gif|bmp|webp|txt|log|csv|tsv|json|xml|md|pdf|docx?|xlsx?|pptx?|zip|7z|rar|tar|gz|mp4|mov|wav|mp3|bin|hex)$/i

function IssueMenu({ select }: { select: (id: number) => void }) {
  const { issues } = useApp()
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(50)
  const results = useMemo(() => {
    const query = search.trim().toLowerCase().replace(/^#/, '')
    if (!query) return issues
    return issues.filter((item) => (issueKey(item.id) + ' ' + item.title).toLowerCase().includes(query))
  }, [issues, search])
  return <>
    <div className="member-tools">
      <label className="member-search">
        <Search size={15} />
        <input type="search" aria-label="搜索缺陷" placeholder="搜索缺陷编号或标题" value={search}
          onChange={(e) => { setSearch(e.target.value); setLimit(50) }}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && e.key === 'Enter' && results[0]) {
              e.preventDefault()
              select(results[0].id)
            }
          }} />
      </label>
    </div>
    <div className="member-options">
      {results.slice(0, limit).map((issue) => (
        <MenuItem key={issue.id} onClick={() => select(issue.id)}>
          <span className="dim">{issueKey(issue.id)}</span>
          <span className="truncate grow" title={issue.title}>{issue.title}</span>
          <Status value={issue.state} workflow={issue.workflow} />
        </MenuItem>
      ))}
      {results.length > limit && <MenuItem onClick={() => setLimit(limit + 50)}>更多缺陷</MenuItem>}
      {!results.length && <div className="menu-label">{issues.length ? '没有匹配的缺陷' : '暂无可关联的缺陷'}</div>}
    </div>
  </>
}

function FileDraft({ file, remove }: { file: File; remove?: () => void }) {
  const [preview, setPreview] = useState('')
  useEffect(() => {
    if (!isAttachmentImage(file.type)) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <div className="thread-staged">
    {preview ? <img src={preview} alt="" /> : <FileText size={16} />}
    <span className="grow truncate" title={file.name}>{file.name}</span>
    <small>{fileSize(file.size)}</small>
    <IconButton name="移除附件" icon={X} onClick={remove} disabled={!remove} />
  </div>
}

export function ThreadComposer({ editor, state, room, send, reply }: Pick<ThreadProps, 'room' | 'send'> & {
  editor: RefObject<HTMLTextAreaElement | null>; state: ReturnType<typeof useThreadDraft>; reply?: ChatMessage
}) {
  const { members, issues, user, toast } = useApp()
  const { draft, update, submit } = state
  const { text, file, issue, replyTo, busy, error } = draft
  const picker = useRef<HTMLInputElement>(null)
  const [drag, dragging] = useState(false)
  const source = issues.find((item) => item.id === issue)
  const canSend = (text.trim() || file || source) && !busy && !reply?.recalled && (!issue || source)
  const author = members.find((m) => m.id === reply?.sender)

  function attach(files: FileList) {
    if (!files.length || busy) return
    const item = files[0]
    if (files.length > 1) return toast('一条消息只能添加一个附件')
    if (file) return toast('请先移除已有附件')
    if (!item.size) return toast('不能添加空文件')
    if (item.size > 10 * 1024 * 1024) return toast('附件不能超过 10 MB')
    if (!supported.test(item.name)) return toast('不支持此文件类型')
    update({ file: item })
    editor.current?.focus()
  }
  function openFiles(images: boolean) {
    if (!picker.current) return
    picker.current.accept = images ? 'image/png,image/jpeg' : ''
    picker.current.click()
  }
  function insert(value: string, mention = false) {
    const area = editor.current
    if (!area || busy) return
    const before = text.slice(0, area.selectionStart)
    const prefix = mention ? appendMention(before, value) : before + value
    const next = prefix + text.slice(area.selectionEnd)
    if (next.length > 4000) return toast('消息不能超过 4000 字')
    update({ text: next })
    requestAnimationFrame(() => {
      area.focus()
      area.setSelectionRange(prefix.length, prefix.length)
    })
  }

  return <div className="thread-editor" data-drag={drag}
    onDragOver={(e) => {
      if (e.dataTransfer.types.includes('Files')) {
        e.preventDefault()
        dragging(true)
      }
    }}
    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) dragging(false) }}
    onDrop={(e) => {
      dragging(false)
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      attach(e.dataTransfer.files)
    }}>
    {error && <div role="alert" className="thread-error"><CircleAlert size={15} />{error}</div>}
    {replyTo && <div className="thread-staged">
      <Reply size={15} />
      <span className="truncate grow">{reply?.recalled ? '原消息已撤回' : !reply ? '引用消息 #' + replyTo :
        (author?.name ?? '前成员') + '：' + (reply.text || reply.file?.name || (reply.issue && issueKey(reply.issue)))}</span>
      <IconButton name="取消引用" icon={X} disabled={busy} onClick={() => update({ replyTo: undefined })} />
    </div>}
    {issue && <div className="thread-staged">
      <Bug size={15} />
      <span className="truncate grow">{issueKey(issue)} · {source?.title ?? '缺陷不可用'}</span>
      <IconButton name="取消关联" icon={X} disabled={busy} onClick={() => update({ issue: undefined })} />
    </div>}
    {file && <FileDraft key={file.name} file={file} remove={busy ? undefined : () => update({ file: undefined })} />}
    <textarea ref={editor} value={text} readOnly={busy} placeholder="输入消息…" aria-label="输入消息"
      rows={2} maxLength={4000}
      onChange={(e) => update({ text: e.target.value })}
      onPaste={(e) => {
        if (!e.clipboardData.files.length) return
        e.preventDefault()
        attach(e.clipboardData.files)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.key !== 'Enter' || e.shiftKey || e.altKey) return
        if (matchMedia('(pointer: coarse)').matches && !e.ctrlKey && !e.metaKey) return
        e.preventDefault()
        if (!e.repeat && canSend) void submit(send)
      }} />
    <div className="thread-tools">
      <Popup name="表情" tip="表情" disabled={busy} className="icon-btn" wide={300} trigger={<Smile size={18} />}>
        {(close) => <div className="thread-faces">{faces.map((code) =>
          <button key={code} onClick={() => { close(); insert(String.fromCodePoint(code)) }}>
            {String.fromCodePoint(code)}
          </button>)}</div>}
      </Popup>
      {room.kind !== 'direct' && (
        <Popup name="提及成员" tip="提及成员" disabled={busy} className="icon-btn" wide={300} trigger={<AtSign size={18} />}>
          {(close) => <MemberMenu name="成员" options={members.filter((m) => m.id !== user.id && room.members.includes(m.id))}
            onChoose={({ name }) => { close(); insert(name, true) }} />}
        </Popup>
      )}
      <IconButton name="添加图片" icon={ImagePlus} disabled={busy || !!file} onClick={() => openFiles(true)} />
      <IconButton name="添加附件" icon={Paperclip} disabled={busy || !!file} onClick={() => openFiles(false)} />
      <input hidden type="file" ref={picker} onChange={(e) => {
        if (e.target.files) attach(e.target.files)
        e.target.value = ''
      }} />
      <span className="thread-tool-divider" />
      <Popup name="关联缺陷" tip="关联缺陷" disabled={busy} className="icon-btn" wide={410} trigger={<Bug size={18} />}>
        {(close) => <IssueMenu select={(id) => {
          close()
          update({ issue: id })
          editor.current?.focus()
        }} />}
      </Popup>
      <span className="grow" />
      {text.length >= 3800 && <small>{text.length}/4000</small>}
      <button type="button" className="btn primary" aria-label={error ? '重试发送' : '发送消息'}
        aria-busy={busy} disabled={!canSend} onClick={() => { editor.current?.focus(); void submit(send) }}>
        {busy ? <LoaderCircle className="thread-spinner" size={15} /> : error ? <RotateCw size={15} /> : <Send size={15} />}
        {error ? '重试' : '发送'}
      </button>
    </div>
  </div>
}
