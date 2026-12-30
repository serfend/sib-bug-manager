import { useRef, useState, type RefObject } from 'react'
import {
  AtSign, Bug, CircleAlert, ImagePlus, LoaderCircle, PanelsTopLeft, Paperclip, Plus, Reply, RotateCw, Send, Smile, Type, X,
} from 'lucide-react'
import type { EditorView } from 'prosemirror-view'
import { chatFiles, chatPreview, inlineImage } from '../../../../shared/chat-content.mjs'
import { allMentions } from '../../../../shared/chat-members.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { useApp } from '../../core/workspace'
import { IconButton, Popup } from '../../ui/controls'
import { MemberMenu } from '../../ui/member-picker'
import { useMemberMention } from './member-actions'
import type { ChatMessage, ThreadProps } from './chat-model'
import type { useThreadDraft } from './thread-draft'
import { DraftAttachment, useThreadInput } from './thread-input'
import { ThreadBody } from './thread-body'
import { MarkdownTools } from './markdown-tools'
import { PageCard, PageMenu } from './page-card'
import { ComposerMenu, FaceMenu, IssueMenu } from './composer-menu'
import { AssistButton } from './assist'
import { ShareCard, useShareable } from './share-card'

export function ThreadComposer({ editor, state, room, send, reply }: Pick<ThreadProps, 'room' | 'send'> & {
  editor: RefObject<EditorView | null>; state: ReturnType<typeof useThreadDraft>; reply?: ChatMessage
}) {
  const { members, issues, user, toast, chatPages } = useApp()
  const { draft, update, submit } = state
  const { text, attachments, page, issue, card, replyTo, busy, error } = draft
  const picker = useRef<HTMLInputElement>(null)
  const [drag, dragging] = useState(false)
  const [formatting, format] = useState(false)
  const [preview, showPreview] = useState(false)
  const source = issues.find((item) => item.id === issue)
  const shareable = useShareable(card)
  const canSend = (text.trim() || attachments?.length || page || source || card) && !busy && !reply?.recalled && shareable &&
    (!issue || source) && (!page || chatPages.some((entry) => entry.key === page))
  const author = members.find((m) => m.id === reply?.sender)

  const { input, attach, insert } = useThreadInput(editor, state, () => {
    if (canSend) void submit(send)
  })
  useMemberMention((name) => {
    if (busy) return toast('消息正在发送，请稍后再提及')
    if (preview) edit()
    insert(name, true)
  })
  function edit() {
    showPreview(false)
    requestAnimationFrame(() => editor.current?.focus())
  }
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
      if (preview) edit()
      attach(e.dataTransfer.files, { left: e.clientX, top: e.clientY })
    }}>
    {error && <div role="alert" className="thread-error"><CircleAlert size={15} />{error}</div>}
    {replyTo && <div className="thread-staged">
      <Reply size={15} />
      <span className="truncate grow">{reply?.recalled ? '原消息已撤回' : !reply ? '引用消息 #' + replyTo :
        (room.cards?.[reply.sender] ?? author?.name ?? '前成员') + '：' + (chatPreview(reply.text, chatFiles(reply), reply.page, reply.card, reply.forward) || reply.file?.name || (reply.issue && issueKey(reply.issue)))}</span>
      <IconButton name="取消引用" icon={X} disabled={busy} onClick={() => update({ replyTo: undefined })} />
    </div>}
    {issue && <div className="thread-staged">
      <Bug size={15} />
      <span className="truncate grow">{issueKey(issue)} · {source?.title ?? '缺陷不可用'}</span>
      <IconButton name="取消关联" icon={X} disabled={busy} onClick={() => update({ issue: undefined })} />
    </div>}
    {page && <div className="thread-staged">
      <PageCard page={page} preview />
      <IconButton name="取消分享界面" icon={X} disabled={busy} onClick={() => update({ page: undefined })} />
    </div>}
    {card && <div className="thread-staged">
      <ShareCard card={card} preview />
      <IconButton name="取消分享名片" icon={X} disabled={busy} onClick={() => update({ card: undefined })} />
    </div>}
    {formatting && <MarkdownTools editor={editor} busy={busy} preview={preview}
      toggle={() => preview ? edit() : showPreview(true)} />}
    <div hidden={preview}>{input}</div>
    {preview && <div className="thread-render" role="region" aria-label="消息预览">
      {text || attachments?.length
        ? <ThreadBody text={text} attachments={attachments} markdown media={({ file }) => (
          <span className={inlineImage(file.name) ? 'thread-draft-image' : 'thread-draft-file'}>
            <DraftAttachment file={file} />
          </span>
        )} />
        : <span className="dim">暂无正文</span>}
    </div>}
    <div className="thread-tools">
      <Popup name="更多功能" tip="更多功能" disabled={busy || preview} className="icon-btn composer-plus" wide={348}
        trigger={<Plus size={20} />}>
        {close => editor.current && <ComposerMenu view={editor.current} draft={draft} stage={update}
          openFiles={openFiles} insert={insert} close={close} />}
      </Popup>
      <Popup name="表情" tip="表情" disabled={busy || preview} className="icon-btn" wide={300} trigger={<Smile size={18} />}>
        {close => <FaceMenu choose={text => { close(); insert(text) }} />}
      </Popup>
      {room.kind !== 'direct' && (
        <Popup name="提及成员" tip="提及成员" disabled={busy || preview} className="icon-btn" wide={300} trigger={<AtSign size={18} />}>
          {(close) => <MemberMenu name="成员" options={[{ id: -1, name: allMentions[0] },
            ...members.filter((m) => m.id !== user.id && room.members.includes(m.id))
              .map((m) => ({ ...m, name: room.cards?.[m.id] ?? m.name }))]}
            onChoose={({ name }) => { close(); insert(name, true) }} />}
        </Popup>
      )}
      <IconButton name="添加图片" icon={ImagePlus} disabled={busy || preview} onClick={() => openFiles(true)} />
      <IconButton name="添加附件" icon={Paperclip} disabled={busy || preview} onClick={() => openFiles(false)} />
      <input hidden multiple type="file" ref={picker} onChange={(e) => {
        if (e.target.files) attach(e.target.files)
        e.target.value = ''
      }} />
      <IconButton name="Markdown 格式" icon={Type} aria-pressed={formatting} disabled={busy}
        onClick={() => { if (preview) edit(); format(!formatting) }} />
      <span className="thread-tool-divider" />
      <Popup name="分享界面" tip="分享界面" disabled={busy || !chatPages.length} className="icon-btn" wide={300}
        trigger={<PanelsTopLeft size={18} />}>
        {(close) => <PageMenu selected={page} choose={(page) => {
          close()
          update({ page })
          if (!preview) editor.current?.focus()
        }} />}
      </Popup>
      <AssistButton busy={!!busy} />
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
        aria-busy={busy} disabled={!canSend} onClick={() => { showPreview(false); editor.current?.focus(); void submit(send) }}>
        {busy ? <LoaderCircle className="thread-spinner" size={15} /> : error ? <RotateCw size={15} /> : <Send size={15} />}
        {error ? '重试' : '发送'}
      </button>
    </div>
  </div>
}
