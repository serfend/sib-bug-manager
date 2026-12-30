import { useMemo, useRef, useState, type RefObject } from 'react'
import {
  AtSign, Bug, CircleAlert, FileText, ImagePlus, LoaderCircle, Paperclip, Reply, RotateCw, Search, Send, Smile, X,
} from 'lucide-react'
import type { EditorView } from 'prosemirror-view'
import { chatPreview } from '../../../../shared/chat-content.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Popup } from '../../ui/controls'
import { Status } from '../../ui/issue-fields'
import { MemberMenu } from '../../ui/member-picker'
import { useMemberMention } from './member-actions'
import type { ChatMessage, ThreadProps } from './chat-model'
import type { useThreadDraft } from './thread-draft'
import { useThreadInput } from './thread-input'
import { fileSize } from './thread-media'

const faces = [
  0x1f600, 0x1f604, 0x1f606, 0x1f602, 0x1f605, 0x1f914, 0x1f609, 0x1f60e,
  0x1f60a, 0x1f60d, 0x1f973, 0x1f607, 0x1f62e, 0x1f62d, 0x1f923, 0x1f644,
  0x1f44d, 0x1f44f, 0x1f44c, 0x1f44b, 0x1f64f, 0x1f4aa, 0x1f91d, 0x1f64c,
  0x1f389, 0x1f680, 0x1f4af, 0x1f525, 0x1f4a1, 0x1f440, 0x2705, 0x2615,
]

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
  return <div className="thread-staged">
    <FileText size={16} />
    <span className="grow truncate" title={file.name}>{file.name}</span>
    <small>{fileSize(file.size)}</small>
    <IconButton name="移除附件" icon={X} onClick={remove} disabled={!remove} />
  </div>
}

export function ThreadComposer({ editor, state, room, send, reply }: Pick<ThreadProps, 'room' | 'send'> & {
  editor: RefObject<EditorView | null>; state: ReturnType<typeof useThreadDraft>; reply?: ChatMessage
}) {
  const { members, issues, user, toast } = useApp()
  const { draft, update, submit } = state
  const { text, images, file, issue, replyTo, busy, error } = draft
  const picker = useRef<HTMLInputElement>(null)
  const [drag, dragging] = useState(false)
  const source = issues.find((item) => item.id === issue)
  const canSend = (text.trim() || images?.length || file || source) && !busy && !reply?.recalled && (!issue || source)
  const author = members.find((m) => m.id === reply?.sender)

  const { input, attach, insert } = useThreadInput(editor, state, () => {
    if (canSend) void submit(send)
  })
  useMemberMention((name) => {
    if (busy) return toast('消息正在发送，请稍后再提及')
    insert(name, true)
  })
  function openFiles(images: boolean) {
    if (!picker.current) return
    picker.current.accept = images ? 'image/png,image/jpeg' : ''
    picker.current.click()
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
      attach(e.dataTransfer.files, { left: e.clientX, top: e.clientY })
    }}>
    {error && <div role="alert" className="thread-error"><CircleAlert size={15} />{error}</div>}
    {replyTo && <div className="thread-staged">
      <Reply size={15} />
      <span className="truncate grow">{reply?.recalled ? '原消息已撤回' : !reply ? '引用消息 #' + replyTo :
        (author?.name ?? '前成员') + '：' + (chatPreview(reply.text, reply.images) || reply.file?.name || (reply.issue && issueKey(reply.issue)))}</span>
      <IconButton name="取消引用" icon={X} disabled={busy} onClick={() => update({ replyTo: undefined })} />
    </div>}
    {issue && <div className="thread-staged">
      <Bug size={15} />
      <span className="truncate grow">{issueKey(issue)} · {source?.title ?? '缺陷不可用'}</span>
      <IconButton name="取消关联" icon={X} disabled={busy} onClick={() => update({ issue: undefined })} />
    </div>}
    {file && <FileDraft key={file.name} file={file} remove={busy ? undefined : () => update({ file: undefined })} />}
    {input}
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
      <IconButton name="添加图片" icon={ImagePlus} disabled={busy} onClick={() => openFiles(true)} />
      <IconButton name="添加附件" icon={Paperclip} disabled={busy || !!file} onClick={() => openFiles(false)} />
      <input hidden multiple type="file" ref={picker} onChange={(e) => {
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
