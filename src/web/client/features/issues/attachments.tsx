import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileImage,
  FileText,
  ImageOff,
  Paperclip,
  RotateCw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { apiFetch, apiPath } from '../../core/api'
import { canCollaborate, canDeleteAttachment } from '../../../../shared/permissions.mjs'
import { useSubmission } from '../../core/draft-guard'
import { relative, stamp } from '../../core/time'
import { useApp, type Issue } from '../../core/workspace'
import { IconButton } from '../../ui/controls'

type Attachment = {
  id: number
  name: string
  size: number
  type: 'image/png' | 'image/jpeg' | 'text/plain'
  width: number | null
  height: number | null
  user: number
  created: number
  canDelete: boolean
}
type Pending = { file: File; error?: string }
const MB = 1024 * 1024
const defaults = { count: 10, file: 5 * MB, total: 20 * MB }
const path = (id: number, suffix = '') => 'issues/' + id + '/attachments' + suffix
const previewUrl = (issue: number, file: Attachment, actor: number) =>
  apiPath(path(issue, '/' + file.id + '?preview=1&actor=' + actor))
const size = (n: number) =>
  n >= MB ? +(n / MB).toFixed(1) + ' MB' : n >= 1024 ? +(n / 1024).toFixed(1) + ' KB' : n + ' B'
const errorText = (err: unknown) =>
  err instanceof Error && !(err instanceof TypeError) ? err.message : '连接失败，请稍后重试'

async function request(url: string, actor: number, options: RequestInit = {}) {
  const res = await apiFetch(url, { ...options, headers: { 'X-Sib-Actor': String(actor), ...options.headers } })
  if (!res.ok) {
    const error = await res.json().catch(() => null)
    throw Error(error?.message || '附件操作失败，请稍后重试')
  }
  return res
}

// Staged files and failures stay local to the current dialog, never in a workspace change.
export function useAttachmentQueue() {
  const { user, toast } = useApp()
  const [pending, setPending] = useState<Pending[]>([])
  const [progress, setProgress] = useState('')
  const writable = useRef(false)
  useLayoutEffect(() => {
    writable.current = canCollaborate(user)
    return () => { writable.current = false }
  }, [user.role])
  async function upload(issue: number, added?: Pending[]) {
    const batch = added ?? pending
    const failed: Pending[] = []
    for (const [index, { file }] of batch.entries()) {
      if (!writable.current) {
        failed.push(...batch.slice(index))
        break
      }
      setProgress(`正在上传 ${index + 1}/${batch.length}`)
      try {
        await request(path(issue), user.id, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Sib-Filename': encodeURIComponent(file.name),
          },
          body: file,
        })
      } catch (err) {
        failed.push({ file, error: errorText(err) })
      }
    }
    setProgress('')
    setPending(added ? [...pending, ...failed] : failed)
    if (failed.length) toast(`${failed.length} 个附件上传失败`)
    else if (batch.length) toast(`已上传 ${batch.length} 个附件`)
    return !failed.length
  }
  return { pending, setPending, progress, upload }
}

export function AttachmentPicker({
  queue,
  disabled = false,
  stored = [],
  limits = defaults,
  issue,
  refresh,
  children,
}: {
  queue: ReturnType<typeof useAttachmentQueue>
  disabled?: boolean
  stored?: Attachment[]
  limits?: typeof defaults
  issue?: number
  refresh?: () => void
  children?: ReactNode
}) {
  const { pending, setPending, progress, upload } = queue
  const { toast, user } = useApp()
  const editable = canCollaborate(user)
  const input = useRef<HTMLInputElement>(null)
  const [dragging, drag] = useState(false)
  const [problem, report] = useState('')
  const busy = !editable || disabled || !!progress
  const count = pending.length + stored.length
  const total = [...stored, ...pending.map((p) => p.file)].reduce((n, file) => n + file.size, 0)

  function add(files: File[]) {
    if (!files.length) return
    if (busy) {
      toast('附件暂不可用，请稍后重试')
      return
    }
    const accepted: Pending[] = []
    const errors: string[] = []
    let bytes = total
    for (const file of files) {
      let error = ''
      if (!/\.(png|jpe?g|txt|log)$/i.test(file.name)) error = '仅支持 PNG、JPG、JPEG、TXT 和 LOG'
      else if (!file.size) error = '不能添加空文件'
      else if (file.size > limits.file) error = '单个附件不能超过 ' + size(limits.file)
      else if (count + accepted.length >= limits.count) error = `最多添加 ${limits.count} 个附件`
      else if (bytes + file.size > limits.total) error = '附件总大小不能超过 ' + size(limits.total)
      if (error) errors.push(file.name + '：' + error)
      else {
        accepted.push({ file })
        bytes += file.size
      }
    }
    report(errors.length ? errors[0] + (errors.length > 1 ? `（共 ${errors.length} 个未添加）` : '') : '')
    if (!accepted.length) {
      toast('未添加附件，请检查文件格式和大小')
      return
    }
    if (issue) void upload(issue, accepted).then(refresh)
    else {
      setPending([...pending, ...accepted])
      toast(`已选择 ${accepted.length} 个附件`)
    }
  }

  useEffect(() => {
    if (!editable) return
    const dialog = input.current?.closest('[role=dialog]')
    const canDrop = (target: EventTarget | null) =>
      target instanceof Node && dialog?.contains(target) && !document.querySelector('dialog[open]')
    function paste(e: ClipboardEvent) {
      const files = e.clipboardData?.files
      if (e.defaultPrevented || !files?.length || document.querySelector('dialog[open]')) return
      e.preventDefault()
      add(Array.from(files))
    }
    function dragOver(e: DragEvent) {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      const over = !!canDrop(e.target) && !busy
      e.dataTransfer.dropEffect = over ? 'copy' : 'none'
      drag(over)
    }
    function leave(e: DragEvent) {
      if (!canDrop(e.relatedTarget)) drag(false)
    }
    function drop(e: DragEvent) {
      drag(false)
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      if (canDrop(e.target)) add(Array.from(e.dataTransfer.files))
    }
    document.addEventListener('paste', paste)
    document.addEventListener('dragover', dragOver)
    document.addEventListener('dragleave', leave)
    document.addEventListener('drop', drop)
    return () => {
      document.removeEventListener('paste', paste)
      document.removeEventListener('dragover', dragOver)
      document.removeEventListener('dragleave', leave)
      document.removeEventListener('drop', drop)
    }
  })

  return (
    <section className="evidence" aria-label="缺陷附件" aria-busy={!!progress}>
      <div className="evidence-heading">
        <h3>附件</h3>
        <small>
          {count}/{limits.count} 个 · {size(total)} / {size(limits.total)}
        </small>
        <div className="grow" />
        {editable && issue && pending.length > 0 && (
          <button className="link" disabled={busy} onClick={() => void upload(issue).then(refresh)}>
            <RotateCw size={13} />
            重试上传
          </button>
        )}
      </div>
      {editable && (
        <>
          <input
            hidden
            ref={input}
            type="file"
            aria-label="选择附件"
            multiple
            accept=".png,.jpg,.jpeg,.txt,.log"
            disabled={busy}
            onChange={(e) => {
              add(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className={'evidence-add' + (dragging ? ' dragging' : '')}
            aria-label="添加附件"
            title="选择或拖放文件，也可直接粘贴截图"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <span aria-live="polite">
              <Paperclip size={16} />
              {progress || (dragging ? '松开添加附件' : '添加附件')}
            </span>
            <small>PNG、JPEG、TXT、LOG · 单个 ≤ {size(limits.file)}</small>
          </button>
        </>
      )}
      {problem && (
        <div role="alert" className="evidence-error">
          <span className="grow">{problem}</span>
          <IconButton name="忽略错误" icon={X} onClick={() => report('')} />
        </div>
      )}
      {pending.map(({ file, error }, index) => (
        <div className="evidence-row" key={index}>
          <span className="evidence-icon">
            {/\.(png|jpe?g)$/i.test(file.name) ? <FileImage size={20} /> : <FileText size={20} />}
          </span>
          <div className="grow">
            <span className="truncate" title={file.name}>
              {file.name}
            </span>
            {error ? (
              <small role="alert" className="evidence-error">
                {error}
              </small>
            ) : (
              <small>{size(file.size)} · 待上传</small>
            )}
          </div>
          <IconButton
            icon={X}
            name={'移除 ' + file.name}
            disabled={busy}
            onClick={() => setPending(pending.filter((_, j) => j !== index))}
          />
        </div>
      ))}
      {children}
    </section>
  )
}

function EvidenceDialog({
  title,
  close,
  children,
  preview = false,
}: {
  title: string
  close?: () => void
  children: ReactNode
  preview?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      className={'evidence-dialog' + (preview ? ' preview' : '')}
      ref={ref}
      aria-label={title}
      closedby={close ? 'closerequest' : 'none'}
      onCancel={(e) => {
        e.preventDefault()
        close?.()
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) close?.()
      }}
    >
      {children}
    </dialog>
  )
}

function Preview({
  files,
  current,
  issue,
  select,
  download,
}: {
  files: Attachment[]
  current: Attachment
  issue: number
  select: (id?: number) => void
  download: (file: Attachment) => void
}) {
  const { user } = useApp()
  const [zoom, setZoom] = useState(false)
  const [broken, fail] = useState(false)
  const index = files.indexOf(current)
  const close = () => select()
  function step(by: number) {
    select(files[(index + by + files.length) % files.length].id)
    setZoom(false)
    fail(false)
  }
  return (
    <EvidenceDialog title="图片预览" close={close} preview>
      <div
        className="evidence-view"
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') step(-1)
          if (e.key === 'ArrowRight') step(1)
        }}
      >
        <div className="evidence-tools">
          <strong className="grow truncate" title={current.name}>
            {current.name}
          </strong>
          <IconButton
            name={zoom ? '适应窗口' : '原始尺寸'}
            icon={zoom ? ZoomOut : ZoomIn}
            disabled={broken}
            onClick={() => setZoom(!zoom)}
          />
          <IconButton name="下载图片" icon={Download} onClick={() => download(current)} />
          <IconButton name="关闭预览" icon={X} onClick={close} />
        </div>
        <div className={'evidence-picture' + (zoom ? ' zoom' : '')} key={current.id}>
          {broken ? (
            <span role="alert">图片加载失败，请重新打开或下载查看</span>
          ) : (
            <img
              crossOrigin="use-credentials"
              src={previewUrl(issue, current, user.id)}
              alt={current.name}
              onError={() => fail(true)}
              onClick={() => setZoom(!zoom)}
              draggable={false}
            />
          )}
        </div>
        <div className="evidence-tools">
          <small className="grow">
            {current.width} × {current.height} · {size(current.size)}
          </small>
          {files.length > 1 && (
            <>
              <IconButton name="上一张" icon={ChevronLeft} onClick={() => step(-1)} />
              <small>
                {index + 1} / {files.length}
              </small>
              <IconButton name="下一张" icon={ChevronRight} onClick={() => step(1)} />
            </>
          )}
        </div>
      </div>
    </EvidenceDialog>
  )
}

function DeleteAttachment({ name, remove }: { name: string; remove: () => Promise<void> }) {
  const [open, show] = useState(false)
  const [busy, run] = useSubmission()
  const [error, report] = useState('')
  function cancel() {
    show(false)
    report('')
  }
  function confirm() {
    return run(async () => {
      report('')
      try {
        await remove()
      } catch (err) {
        report('删除失败：' + errorText(err))
      }
    })
  }
  return (
    <>
      <IconButton name={'删除 ' + name} icon={Trash2} onClick={() => show(true)} />
      {open && (
        <EvidenceDialog title="删除附件" close={busy ? undefined : cancel}>
          <div className="evidence-confirm">
            <h3>删除附件</h3>
            <p>确定删除「{name}」吗？删除后无法恢复。</p>
            {error && (
              <p className="evidence-error" role="alert">
                {error}
              </p>
            )}
            <div>
              <button className="btn" disabled={busy} onClick={cancel}>
                取消
              </button>
              <button className="btn" aria-busy={busy} disabled={busy} onClick={confirm}>
                {busy ? '删除中…' : error ? '重试删除' : '确认删除'}
              </button>
            </div>
          </div>
        </EvidenceDialog>
      )}
    </>
  )
}

function AttachmentRow({
  issue,
  file,
  preview,
  download,
  remove,
}: {
  issue: number
  file: Attachment
  preview: () => void
  download: () => void
  remove: () => Promise<void>
}) {
  const { user, members } = useApp()
  const [broken, fail] = useState(false)
  const author = members.find((m) => m.id === file.user)
  const image = file.type !== 'text/plain'
  return (
    <div className="evidence-row">
      {image ? (
        <button className="evidence-icon" aria-label={'预览 ' + file.name} title="预览图片" onClick={preview}>
          {broken ? (
            <ImageOff size={20} />
          ) : (
            <img
              crossOrigin="use-credentials"
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => fail(true)}
              src={previewUrl(issue, file, user.id)}
            />
          )}
        </button>
      ) : (
        <span className="evidence-icon">
          <FileText size={20} />
        </span>
      )}
      <div className="grow">
        <button className="truncate" title={file.name} onClick={image ? preview : download}>
          {file.name}
        </button>
        <small className="truncate" title={stamp(file.created)}>
          {size(file.size)} · {author?.name || '已离开成员'} · {relative(file.created)}
        </small>
      </div>
      <IconButton name={'下载 ' + file.name} icon={Download} onClick={download} />
      {file.canDelete && canDeleteAttachment(user, file) && <DeleteAttachment name={file.name} remove={remove} />}
    </div>
  )
}

export function Attachments({ issue, queue }: { issue: Issue; queue: ReturnType<typeof useAttachmentQueue> }) {
  const { user, toast } = useApp()
  const [data, setData] = useState<{ attachments: Attachment[]; limits: typeof defaults }>()
  const [problem, report] = useState('')
  const [generation, reload] = useState(0)
  const [selected, select] = useState<number>()
  const refresh = () => reload((n) => n + 1)
  const id = issue.id
  const files = data?.attachments ?? []
  const images = files.filter((f) => f.type !== 'text/plain')
  const preview = images.find((f) => f.id === selected)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    request(path(id), user.id, { signal })
      .then((res) => res.json())
      .then((result) => {
        if (signal.aborted) return
        setData(result)
        report('')
      })
      .catch((err) => {
        if (!signal.aborted) report(errorText(err))
      })
    return () => controller.abort()
  }, [id, user.id, user.role, issue.history.length, generation])

  async function download(file: Attachment) {
    try {
      const res = await request(path(id, '/' + file.id), user.id)
      const url = URL.createObjectURL(await res.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = file.name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch (err) {
      toast('下载失败：' + errorText(err))
      refresh()
    }
  }
  async function remove(file: Attachment) {
    await request(path(id, '/' + file.id), user.id, { method: 'DELETE' })
    setData((current) =>
      current && { ...current, attachments: current.attachments.filter((item) => item.id !== file.id) },
    )
    toast('已删除附件')
    refresh()
  }
  return (
    <AttachmentPicker
      queue={queue}
      issue={id}
      disabled={!data}
      stored={files}
      limits={data?.limits}
      refresh={refresh}
    >
      {problem && (
        <div className="evidence-error" role="alert">
          <span className="grow">附件列表加载失败：{problem}</span>
          <button className="link" onClick={refresh}>
            <RotateCw size={13} />
            重新加载
          </button>
        </div>
      )}
      {files.map((file) => (
        <AttachmentRow
          key={file.id}
          issue={id}
          file={file}
          preview={() => select(file.id)}
          download={() => download(file)}
          remove={() => remove(file)}
        />
      ))}
      {preview && <Preview files={images} current={preview} issue={id} select={select} download={download} />}
    </AttachmentPicker>
  )
}
