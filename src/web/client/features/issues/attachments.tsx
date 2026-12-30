import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Download,
  FileImage,
  FileText,
  ImageOff,
  RotateCw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  attachmentKindHeader,
  attachmentLabel,
  attachmentLimits,
  currentOutput,
  generalAttachment,
  isAttachmentImage,
} from '../../../../shared/attachments.mjs'
import { apiFetch, apiPath } from '../../core/api'
import { canIssue, canDeleteAttachment, issueScope } from '../../../../shared/permissions.mjs'
import { useSubmission } from '../../core/draft-guard'
import { relative, stamp } from '../../core/time'
import { useApp, type Issue } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { AttachmentInputs, type AttachmentKind } from './attachment-inputs'
import { MeasurementToolbar } from './measurement-toolbar'

export type Attachment = {
  id: number
  name: string
  size: number
  type: 'image/png' | 'image/jpeg' | 'text/plain'
  kind: AttachmentKind
  width: number | null
  height: number | null
  user: number
  created: number
  canDelete: boolean
}
type Pending = { file: File; kind: AttachmentKind; error?: string }
const MB = 1024 * 1024
const textLimit = 64 * 1024
export { attachmentLimits }
type AttachmentList = { attachments: Attachment[]; limits: typeof attachmentLimits }
const path = (id: number, suffix = '') => 'issues/' + id + '/attachments' + suffix
export const previewUrl = (issue: number, file: Attachment, actor: number) =>
  apiPath(path(issue, '/' + file.id + '?preview=1&actor=' + actor))
const size = (n: number) =>
  n >= MB ? +(n / MB).toFixed(1) + ' MB' : n >= 1024 ? +(n / 1024).toFixed(1) + ' KB' : n + ' B'
const errorText = (err: unknown) =>
  err instanceof Error && !(err instanceof TypeError) ? err.message : '连接失败，请稍后重试'

export function selectAttachments(files: File[], limits: typeof attachmentLimits, count: number, bytes: number, imageOnlyError?: string) {
  const accepted: File[] = []
  const errors: string[] = []
  for (const file of files) {
    let error = ''
    if (imageOnlyError && !/\.(png|jpe?g)$/i.test(file.name)) error = imageOnlyError
    else if (!/\.(png|jpe?g|txt|log)$/i.test(file.name)) error = '仅支持 PNG、JPG、JPEG、TXT 和 LOG'
    else if (!file.size) error = '不能添加空文件'
    else if (file.size > limits.file) error = '单个附件不能超过 ' + size(limits.file)
    else if (count + accepted.length >= limits.count) error = `最多添加 ${limits.count} 个附件`
    else if (bytes + file.size > limits.total) error = '附件总大小不能超过 ' + size(limits.total)
    if (error) errors.push(file.name + '：' + error)
    else {
      accepted.push(file)
      bytes += file.size
    }
  }
  const problem = errors.length ? errors[0] + (errors.length > 1 ? `（共 ${errors.length} 个未添加）` : '') : ''
  return { accepted, problem }
}

function CurrentOutputLabel() {
  return (
    <small className="evidence-current">
      <Activity size={14} aria-hidden="true" />
      {attachmentLabel(currentOutput)}
    </small>
  )
}

async function request(url: string, actor: number, options: RequestInit = {}) {
  const res = await apiFetch(url, { ...options, headers: { 'X-Sib-Actor': String(actor), ...options.headers } })
  if (!res.ok) {
    const error = await res.json().catch(() => null)
    throw Object.assign(Error(error?.message || '附件操作失败，请稍后重试'), { status: res.status })
  }
  return res
}

function requestFile(issue: number, id: number, actor: number, signal?: AbortSignal) {
  return request(path(issue, '/' + id), actor, { signal })
}

export async function uploadAttachment(issue: number, actor: number, file: File, kind: AttachmentKind = generalAttachment): Promise<Attachment> {
  const response = await request(path(issue), actor, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Sib-Filename': encodeURIComponent(file.name),
      ...(kind === currentOutput && { [attachmentKindHeader]: kind }),
    },
    body: file,
  })
  return response.json()
}

async function readTextPreview(res: Response, bytes: number) {
  if (!res.body || res.headers.get('Content-Type')?.split(';')[0] !== 'text/plain')
    throw Error('附件不是纯文本，请下载查看')
  const reader = res.body.getReader()
  const prefix = new Uint8Array(Math.min(bytes, textLimit))
  let offset = 0
  while (offset < prefix.length) {
    const { done, value } = await reader.read()
    if (done) throw Error('附件内容不完整')
    const part = value.subarray(0, prefix.length - offset)
    prefix.set(part, offset)
    offset += part.length
  }
  await reader.cancel()
  // Leave any incomplete UTF-8 character at the cutoff in the decoder.
  return new TextDecoder().decode(prefix, { stream: bytes > textLimit })
}

// Staged files and failures stay local to the current dialog, never in a workspace change.
export function useAttachmentQueue(target?: Issue) {
  const { user, toast, project } = useApp()
  const editable = canIssue(user, 'upload', target ?? { project: project.id, reporter: user.id })
  const [pending, setPending] = useState<Pending[]>([])
  const [progress, setProgress] = useState('')
  const writable = useRef(false)
  useLayoutEffect(() => {
    writable.current = editable
    return () => { writable.current = false }
  }, [editable])
  async function upload(issue: number, added?: Pending[], copies: File[] = []) {
    const batch = added ?? [...pending, ...copies.map((file): Pending => ({ file, kind: generalAttachment }))]
    const failed: Pending[] = []
    for (const [index, { file, kind }] of batch.entries()) {
      if (!writable.current) {
        failed.push(...batch.slice(index))
        break
      }
      setProgress(`正在上传${attachmentLabel(kind)} ${index + 1}/${batch.length}`)
      try {
        await uploadAttachment(issue, user.id, file, kind)
      } catch (err) {
        failed.push({ file, kind, error: errorText(err) })
      }
    }
    setProgress('')
    setPending(added ? [...pending, ...failed] : failed)
    if (failed.length) toast(`${failed.length} 个附件上传失败`)
    else if (batch.length) toast(`已上传 ${batch.length} 个附件`)
    return !failed.length
  }
  return { pending, setPending, progress, upload, editable }
}

export function AttachmentPicker({
  queue,
  measurements = false,
  disabled = false,
  stored = [],
  limits = attachmentLimits,
  issue,
  refresh,
  children,
}: {
  queue: ReturnType<typeof useAttachmentQueue>
  measurements?: boolean
  disabled?: boolean
  stored?: Pick<Attachment, 'size'>[]
  limits?: typeof attachmentLimits
  issue?: number
  refresh?: () => void
  children?: ReactNode
}) {
  const { pending, setPending, progress, upload, editable } = queue
  const { toast } = useApp()
  const [problem, report] = useState('')
  const busy = !editable || disabled || !!progress
  const count = pending.length + stored.length
  const total = [...stored, ...pending.map((p) => p.file)].reduce((n, file) => n + file.size, 0)

  function add(files: File[], kind: AttachmentKind) {
    if (!files.length) return false
    if (busy) {
      toast('附件暂不可用，请稍后重试')
      return false
    }
    const batch = selectAttachments(files, limits, count, total,
      kind === currentOutput ? '电流输出图仅支持 PNG、JPEG 图片' : undefined)
    const accepted = batch.accepted.map((file) => ({ file, kind }))
    report(batch.problem)
    if (!accepted.length) {
      toast('未添加附件，请检查文件格式和大小')
      return false
    }
    if (issue) void upload(issue, accepted).then(refresh)
    else {
      setPending([...pending, ...accepted])
      toast(`已选择 ${accepted.length} ${kind === currentOutput ? '张电流输出图' : '个附件'}`)
    }
    return true
  }

  return (
    <section className="evidence" aria-label="缺陷附件" aria-busy={!!progress}>
      <div className="evidence-heading">
        <h3>附件</h3>
        <small aria-live="polite">
          {progress || (
            <>{count}/{limits.count} 个 · {size(total)} / {size(limits.total)} · 单个 ≤ {size(limits.file)}</>
          )}
        </small>
        {editable && issue && pending.length > 0 && (
          <button className="link" disabled={busy} onClick={() => void upload(issue).then(refresh)}>
            <RotateCw size={13} />
            重试上传
          </button>
        )}
      </div>
      {editable && measurements && <MeasurementToolbar disabled={busy} add={add} />}
      {editable && <AttachmentInputs busy={busy} add={add} />}
      {problem && (
        <div role="alert" className="evidence-error">
          <span className="grow">{problem}</span>
          <IconButton name="忽略错误" icon={X} onClick={() => report('')} />
        </div>
      )}
      {pending.map(({ file, kind, error }, index) => (
        <div
          className="evidence-row"
          data-kind={kind}
          data-image={isAttachmentImage(file.type) || undefined}
          key={index}
          role="group"
          aria-label={attachmentLabel(kind) + '：' + file.name}
        >
          {isAttachmentImage(file.type) ? <PendingImage file={file} kind={kind} /> :
            <span className="evidence-icon">
              {/\.(png|jpe?g)$/i.test(file.name) ? <FileImage size={20} /> : <FileText size={20} />}
            </span>}
          <div className="grow">
            {kind === currentOutput && <CurrentOutputLabel />}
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
            disabled={disabled || !!progress}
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

export function PendingImage({ file, kind }: Pending) {
  const [url, setUrl] = useState('')
  const [open, show] = useState(false)
  const [broken, fail] = useState(false)
  useLayoutEffect(() => {
    const src = URL.createObjectURL(file)
    setUrl(src)
    fail(false)
    show(false)
    return () => URL.revokeObjectURL(src)
  }, [file])
  return <>
    <button type="button" className="evidence-icon" aria-label={'预览待上传图片 ' + file.name}
      title="预览待上传图片" onClick={() => show(true)}>
      {broken ? <ImageOff size={20} /> :
        url && <img src={url} alt="" draggable={false} onError={() => fail(true)} />}
    </button>
    {open && <ImagePreview src={url} current={{ kind, name: file.name, size: file.size }}
      close={() => show(false)} />}
  </>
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
  const index = files.indexOf(current)
  return <ImagePreview src={previewUrl(issue, current, user.id)} current={current}
    close={() => select()} download={() => download(current)}
    gallery={files.length > 1 ? { index, count: files.length,
      step: (by) => select(files[(index + by + files.length) % files.length].id) } : undefined} />
}

export function ImagePreview({ src, current, close, download, gallery }: {
  src: string
  current: Pick<Attachment, 'name'> & Partial<Pick<Attachment, 'kind' | 'size' | 'width' | 'height'>>
  close: () => void
  download?: () => void
  gallery?: { index: number; count: number; step: (by: number) => void }
}) {
  const [zoom, setZoom] = useState(false)
  const [broken, fail] = useState(false)
  function step(by: number) {
    if (!gallery) return
    gallery.step(by)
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
          <div className="grow">
            {current.kind === currentOutput && <CurrentOutputLabel />}
            <strong className="truncate" title={current.name}>
              {current.name}
            </strong>
          </div>
          <IconButton
            name={zoom ? '适应窗口' : '原始尺寸'}
            icon={zoom ? ZoomOut : ZoomIn}
            disabled={broken}
            onClick={() => setZoom(!zoom)}
          />
          {download && <IconButton name="下载图片" icon={Download} onClick={download} />}
          <IconButton name="关闭预览" icon={X} onClick={close} />
        </div>
        <div className={'evidence-picture' + (zoom ? ' zoom' : '')} key={src}>
          {broken ? (
            <span role="alert">{download ? '图片加载失败，请重新打开或下载查看' : '图片无法预览，请检查文件'}</span>
          ) : (
            <img
              crossOrigin="use-credentials"
              src={src}
              alt={current.name}
              onError={() => fail(true)}
              onClick={() => setZoom(!zoom)}
              draggable={false}
            />
          )}
        </div>
        <div className="evidence-tools">
          <small className="grow">
            {current.size !== undefined && <>
              {current.width && current.height ? current.width + ' × ' + current.height : '待上传'} · {size(current.size)}
            </>}
          </small>
          {gallery && (
            <>
              <IconButton name="上一张" icon={ChevronLeft} onClick={() => step(-1)} />
              <small>
                {gallery.index + 1} / {gallery.count}
              </small>
              <IconButton name="下一张" icon={ChevronRight} onClick={() => step(1)} />
            </>
          )}
        </div>
      </div>
    </EvidenceDialog>
  )
}

function TextPreview({
  issue,
  file,
  close,
  download,
}: {
  issue: number
  file: Attachment
  close: () => void
  download: () => void
}) {
  const { user } = useApp()
  const [content, setContent] = useState<string>()
  const [problem, report] = useState('')
  const [attempt, reload] = useState(0)
  function retry() {
    report('')
    reload((n) => n + 1)
  }
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    requestFile(issue, file.id, user.id, signal)
      .then((res) => readTextPreview(res, file.size))
      .then((text) => {
        if (!signal.aborted) setContent(text)
      })
      .catch((err) => {
        if (!signal.aborted) report(errorText(err))
      })
    return () => controller.abort()
  }, [issue, file.id, file.size, user.id, attempt])

  return (
    <EvidenceDialog title="文本预览" close={close} preview>
      <div className="evidence-view">
        <div className="evidence-tools">
          <strong className="grow truncate" title={file.name}>
            {file.name}
          </strong>
          <IconButton name="下载完整文件" icon={Download} onClick={download} />
          <IconButton name="关闭预览" icon={X} onClick={close} />
        </div>
        {problem ? (
          <div className="evidence-text evidence-error" role="alert">
            <span>预览加载失败：{problem}</span>
            <button className="link" onClick={retry}>
              <RotateCw size={13} />
              重试
            </button>
          </div>
        ) : content === undefined ? (
          <div className="evidence-text" role="status">
            正在加载文本…
          </div>
        ) : (
          <pre className="evidence-text" tabIndex={0}>
            {content}
          </pre>
        )}
        <div className="evidence-tools">
          <small className="grow" aria-live="polite">
            {size(file.size)}
            {content !== undefined && file.size > textLimit && (
              <> · 预览已截断，仅显示前 {size(textLimit)}，请下载完整文件查看全部内容</>
            )}
          </small>
        </div>
      </div>
    </EvidenceDialog>
  )
}

function DeleteAttachment({ file, remove }: { file: Attachment; remove: () => Promise<void> }) {
  const title = '删除' + attachmentLabel(file.kind)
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
      <IconButton name={'删除 ' + file.name} icon={Trash2} onClick={() => show(true)} />
      {open && (
        <EvidenceDialog title={title} close={busy ? undefined : cancel}>
          <div className="evidence-confirm">
            <h3>{title}</h3>
            <p>确定删除「{file.name}」吗？删除后无法恢复。</p>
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
  const { user, members, project } = useApp()
  const [broken, fail] = useState(false)
  const author = members.find((m) => m.id === file.user)
  const image = isAttachmentImage(file.type)
  const previewable = image || file.type === 'text/plain'
  return (
    <div
      className="evidence-row"
      data-kind={file.kind}
      data-image={image || undefined}
      role="group"
      aria-label={attachmentLabel(file.kind) + '：' + file.name}
    >
      {previewable ? (
        <button
          className="evidence-icon"
          aria-label={'预览 ' + file.name}
          title={image ? '预览图片' : '预览文本'}
          onClick={preview}
        >
          {!image ? (
            <FileText size={20} />
          ) : broken ? (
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
        {file.kind === currentOutput && <CurrentOutputLabel />}
        <button className="truncate" title={file.name} onClick={previewable ? preview : download}>
          {file.name}
        </button>
        <small className="truncate" title={stamp(file.created)}>
          {size(file.size)} · {author?.name || '已离开成员'} · {relative(file.created)}
        </small>
      </div>
      <IconButton name={'下载 ' + file.name} icon={Download} onClick={download} />
      {file.canDelete && canDeleteAttachment(user, file, project.id) && <DeleteAttachment file={file} remove={remove} />}
    </div>
  )
}

export function useIssueAttachments(issue: Issue) {
  const { user, toast } = useApp()
  const writable = issueScope(user, 'deleteAttachment', issue.project) !== 'none'
  const [data, setData] = useState<AttachmentList>()
  const [problem, report] = useState('')
  const [generation, reload] = useState(0)
  const [selected, select] = useState<number>()
  const refresh = () => reload((n) => n + 1)
  const id = issue.id
  const files = data?.attachments ?? []
  const images = files.filter((f) => isAttachmentImage(f.type))
  useLayoutEffect(() => select(undefined), [id, user.id, user.role])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    request(path(id), user.id, { signal })
      .then((res) => res.json())
      .then((result: AttachmentList) => {
        if (signal.aborted) return
        setData(result)
        select((current) => result.attachments.some((file) => file.id === current) ? current : undefined)
        report('')
      })
      .catch((err) => {
        if (signal.aborted) return
        if ([401, 403, 404, 409].includes(err.status)) {
          setData(undefined)
          select(undefined)
        }
        report(errorText(err))
      })
    return () => controller.abort()
  }, [id, user.id, user.role, writable, issue.history.length, generation])

  async function download(file: Attachment) {
    try {
      const res = await requestFile(id, file.id, user.id)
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
    toast('已删除' + attachmentLabel(file.kind))
    refresh()
  }
  return { id, files, images, selected, select, data, problem, refresh, download, remove }
}

export function Attachments({ list, queue }: {
  list: ReturnType<typeof useIssueAttachments>
  queue: ReturnType<typeof useAttachmentQueue>
}) {
  const { id, files, images, selected, select, data, problem, refresh, download, remove } = list
  const preview = images.find((f) => f.id === selected)
  const text = files.find((f) => f.id === selected && f.type === 'text/plain')
  return (
    <AttachmentPicker
      queue={queue}
      measurements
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
      {text && (
        <TextPreview
          key={text.id + ':' + text.created + ':' + text.size}
          issue={id}
          file={text}
          close={() => select(undefined)}
          download={() => download(text)}
        />
      )}
    </AttachmentPicker>
  )
}
