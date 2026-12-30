import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Copy, Ellipsis, Heart, ImageOff, MessageCircle, Reply,
  SendHorizontal, Trash2, UserRound, X,
} from 'lucide-react'
import { useSubmission } from '../../core/draft-guard'
import { relative, stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { ImagePreview } from '../issues/attachments'
import { momentApi, type Moment } from './api'
import { MomentEmoji } from './composer'
import { AudienceOptions, AudiencePicker, visibilityOptions } from './audience'
import './post.css'

export function momentTime(created: number) {
  const date = new Date(created)
  return Date.now() - created < 7 * 86400000 || date.getFullYear() === new Date().getFullYear()
    ? relative(created) : date.toLocaleDateString('zh-CN')
}

function PostText({ text }: { text: string }) {
  const body = useRef<HTMLParagraphElement>(null)
  const [expanded, expand] = useState(false)
  const [long, showMore] = useState(false)
  useLayoutEffect(() => {
    if (expanded) return
    const el = body.current!
    const check = () => showMore(el.scrollHeight > el.clientHeight + 1)
    const observer = new ResizeObserver(check)
    observer.observe(el)
    check()
    return () => observer.disconnect()
  }, [expanded, text])
  return <div className="moment-text">
    <p ref={body} data-collapsed={!expanded || undefined}>{text}</p>
    {long && <button type="button" className="link" aria-expanded={expanded}
      onClick={() => expand(!expanded)}>{expanded ? '收起' : '全文'}</button>}
  </div>
}

function Picture({ src, index, open }: { src: string; index: number; open: () => void }) {
  const [broken, fail] = useState(false)
  return <button type="button" aria-label={'预览图片 ' + (index + 1)} onClick={open}>
    {broken ? <ImageOff size={22} aria-label="图片加载失败" /> :
      <img alt="" loading="lazy" crossOrigin="use-credentials" src={src} onError={() => fail(true)} />}
  </button>
}

function Pictures({ post }: { post: Moment }) {
  const { user } = useApp()
  const [index, select] = useState<number>()
  const { image } = momentApi(user.id)
  const count = post.images
  return <div className="moment-pictures" data-count={count}>
    {Array.from({ length: count }, (_, i) =>
      <Picture key={i} src={image(post.id, i)} index={i} open={() => select(i)} />)}
    {index !== undefined && <ImagePreview src={image(post.id, index)}
      current={{ name: '动态图片 ' + (index + 1) }} close={() => select(undefined)}
      gallery={count > 1 ? { index, count, step: (by) => select((index + by + count) % count) } : undefined} />}
  </div>
}

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)
  // HTTP intranet deployments have no Clipboard API.
  const input = document.createElement('textarea')
  input.style.cssText = 'position:fixed;inset:0;opacity:0;pointer-events:none'
  input.value = text
  input.readOnly = true
  document.body.append(input)
  try {
    input.select()
    if (!document.execCommand('copy')) throw Error()
  } finally {
    input.remove()
  }
}

const commentLimit = 500
const notFound = (err: unknown) => err instanceof Error && 'status' in err && err.status === 404

export function MomentPost({ post, onAuthor, onChange }: {
  post: Moment
  onAuthor: (id: number) => void
  onChange: (id: number, updated?: Moment) => void
}) {
  const { user, directory, toast } = useApp()
  const api = momentApi(user.id)
  const own = user.id === post.author
  const { icon: Audience, label } = visibilityOptions[post.visibility]
  const [choosing, choose] = useState(false)
  const liked = post.likes.includes(user.id)
  const [busy, run] = useSubmission()
  const [deleting, confirmDelete] = useState<number | 'post'>()
  const [allLikes, showLikes] = useState(false)
  const [allComments, showComments] = useState(false)
  const [editing, edit] = useState(false)
  const [reply, replyTo] = useState<number>()
  const [text, write] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const member = (id: number) => id === user.id ? user : directory.find((m) => m.id === id)
  const name = (id: number) => member(id)?.name ?? '前成员'
  const author = member(post.author)
  const commentById = (id: number) => post.comments.find((item) => item.id === id)
  const target = reply === undefined ? undefined : commentById(reply)
  const lostTarget = reply !== undefined && !target
  const canSend = !busy && !!text.trim() && !lostTarget

  function person(id: number) {
    return <button className="moment-person" type="button" title={member(id)?.login} onClick={() => onAuthor(id)}>{name(id)}</button>
  }
  function change(action: () => Promise<Moment | void>, done?: () => void) {
    void run(async () => {
      try {
        const updated = await action()
        onChange(post.id, updated || undefined)
        done?.()
      } catch (err) {
        toast(err instanceof Error ? err.message : '操作失败，请稍后重试')
        if (notFound(err)) {
          // Both a removed reply target and a newly private post return 404.
          confirmDelete(undefined)
          try {
            onChange(post.id, await api.get(post.id))
          } catch (reload) {
            if (notFound(reload)) onChange(post.id)
          }
        }
      }
    })
  }
  function start(id?: number) {
    replyTo(id)
    edit(true)
    if (editing) editor.current?.focus()
  }
  function close() {
    edit(false)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  function send() {
    if (!canSend) return
    change(() => api.comment(post.id, text.trim(), reply), () => {
      write('')
      replyTo(undefined)
      close()
    })
  }
  function insert(emoji: string) {
    const field = editor.current!
    const index = field.selectionStart
    const next = text.slice(0, index) + emoji + text.slice(field.selectionEnd)
    if (next.length > commentLimit) return toast('评论最多 ' + commentLimit + ' 个字符')
    write(next)
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(index + emoji.length, index + emoji.length)
    })
  }

  return <article className="moment-post" data-post-id={post.id} aria-label={name(post.author) + '的动态'}>
    <button type="button" className="moment-face" aria-label={'查看' + name(post.author) + '的动态'}
      onClick={() => onAuthor(post.author)}><Avatar member={author} size={40} /></button>
    <div className="moment-body">
      <div className="moment-head">
        <div className="grow">
          <div className="moment-byline">{person(post.author)}
            {author?.login && <small className="truncate" title={author.login}>{author.login}</small>}
          </div>
          <div className="moment-meta">
            <time dateTime={new Date(post.created).toISOString()} title={stamp(post.created)}>{momentTime(post.created)}</time>
            <span><Audience size={13} />{label}</span>
          </div>
        </div>
        <Popup name="更多操作" tip="更多操作" className="icon-btn" align="right" trigger={<Ellipsis size={20} />}>
          {(dismiss) => <>
            <MenuItem onClick={() => { dismiss(); onAuthor(post.author) }}><UserRound size={15} />查看作者动态</MenuItem>
            {post.text && <MenuItem onClick={() => {
              dismiss()
              void copyText(post.text).then(() => toast('文字已复制'), () => toast('复制失败，请手动复制'))
            }}><Copy size={15} />复制文字</MenuItem>}
            {own && <>
              <hr />
              <div className="menu-label">谁可以看</div>
              <AudienceOptions compact disabled={busy} value={post.visibility} close={dismiss} choose={visibility => {
                if (visibility === 'custom') choose(true)
                else if (visibility !== post.visibility) change(() => api.visibility(post.id, { visibility }),
                  () => toast('已设为' + visibilityOptions[visibility].label))
              }} />
              <hr />
              <button type="button" className="menu-item moment-delete" disabled={busy}
                onClick={() => { dismiss(); confirmDelete('post') }}><Trash2 size={15} />删除动态</button>
            </>}
          </>}
        </Popup>
      </div>
      {choosing && <AudiencePicker scope={post} close={() => choose(false)} disabled={busy}
        save={scope => change(() => api.visibility(post.id, scope), () => { choose(false); toast('可见范围已更新') })} />}
      {post.text && <PostText text={post.text} />}
      {post.images > 0 && <Pictures post={post} />}
      <div className="moment-actions">
        <button type="button" aria-label={liked ? '取消点赞' : '点赞'} aria-pressed={liked} disabled={busy}
          onClick={() => change(() => api.like(post.id, !liked))}>
          <Heart size={17} fill={liked ? 'currentColor' : 'none'} />{post.likes.length || '赞'}
        </button>
        <button type="button" ref={trigger} aria-label="评论" aria-expanded={editing} disabled={busy}
          onClick={() => editing ? close() : start(reply)}>
          <MessageCircle size={17} />{post.comments.length || '评论'}
        </button>
      </div>
      {(!!post.likes.length || !!post.comments.length) && <div className="moment-discussion">
        {!!post.likes.length && <div className="moment-likes">
          <Heart size={14} aria-label="点赞成员" />
          <div className="grow">
            {post.likes.slice(0, allLikes ? undefined : 8).map((id, i) =>
              <Fragment key={id}>{i > 0 && '、'}{person(id)}</Fragment>)}
            {post.likes.length > 8 && <button className="link" type="button" aria-expanded={allLikes}
              onClick={() => showLikes(!allLikes)}>{allLikes ? '收起' : '等 ' + post.likes.length + ' 人'}</button>}
          </div>
        </div>}
        {!!post.comments.length && <div className="moment-comments">
          {post.comments.length > 3 && <button className="link" type="button" aria-expanded={allComments}
            onClick={() => showComments(!allComments)}>{allComments ? '收起评论' : '查看全部 ' + post.comments.length + ' 条评论'}</button>}
          {post.comments.slice(allComments ? 0 : -3).map((comment) => {
            const replied = comment.replyTo && commentById(comment.replyTo)
            return <div key={comment.id} className="moment-comment">
              <div className="grow">
                {person(comment.author)}
                {!!comment.replyTo && <> <span className="dim">回复</span> {replied ? person(replied.author) : '已删除评论'}</>}
                ：<span className="moment-comment-text">{comment.text}</span>
                <time title={stamp(comment.created)}>{momentTime(comment.created)}</time>
              </div>
              <IconButton name={'回复 ' + name(comment.author)} disabled={busy} icon={Reply} onClick={() => start(comment.id)} />
              {comment.author === user.id && <IconButton name="删除评论" icon={Trash2} disabled={busy}
                onClick={() => confirmDelete(comment.id)} />}
            </div>
          })}
        </div>}
      </div>}
      {editing && <div className="moment-editor">
        {reply !== undefined && <div className="moment-reply">
          <span className="grow truncate">{target ? '回复 ' + name(target.author) : '该评论已删除'}</span>
          <IconButton name="取消回复" icon={X} disabled={busy} onClick={() => start()} />
        </div>}
        <textarea aria-label="评论" ref={editor} rows={2} maxLength={commentLimit} placeholder="写评论…"
          autoFocus value={text} readOnly={busy} onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || busy) return
            if (e.key === 'Escape') {
              e.stopPropagation()
              close()
            } else if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }} />
        <div className="moment-editor-tools">
          <MomentEmoji insert={insert} disabled={busy} />
          <span className="grow" />
          <small>{text.length} / {commentLimit}</small>
          <IconButton name="发送评论" icon={SendHorizontal} disabled={!canSend} onClick={send} />
        </div>
      </div>}
    </div>
    {deleting !== undefined && createPortal(<Modal small title={deleting === 'post' ? '删除动态' : '删除评论'}
      close={() => { if (!busy) confirmDelete(undefined) }}
      footer={<>
        <button type="button" className="btn" disabled={busy} onClick={() => confirmDelete(undefined)}>取消</button>
        <button type="button" className="btn moment-delete" disabled={busy} onClick={() => change(
          () => deleting === 'post' ? api.remove(post.id).then(() => undefined) : api.removeComment(post.id, deleting),
          () => { confirmDelete(undefined); toast(deleting === 'post' ? '动态已删除' : '评论已删除') },
        )}>删除</button>
      </>}>
      <p>{deleting === 'post' ? '配图、点赞和评论也会一并删除。确定删除这条动态吗？' : '删除后无法恢复，确定删除这条评论吗？'}</p>
    </Modal>, document.body)}
  </article>
}
