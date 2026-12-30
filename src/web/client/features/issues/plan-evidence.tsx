import { createContext, useContext, useRef, useState, type ClipboardEvent } from 'react'
import { ExternalLink, Images, Link2, Paperclip, X } from 'lucide-react'
import { generalAttachment } from '../../../../shared/attachments.mjs'
import { isMediaLink, planScreenshots, screenshotEvidence } from '../../../../shared/verification-plan.mjs'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Popup } from '../../ui/controls'
import { attachmentLimits, PendingImage, previewUrl, selectAttachments, uploadAttachment, type useIssueAttachments } from './attachments'

export const PlanAttachments = createContext<ReturnType<typeof useIssueAttachments> | null>(null)

function PlanScreenshot({ id }: { id: number }) {
  const { user } = useApp()
  const list = useContext(PlanAttachments)!
  const file = list.images.find((item) => item.id === id)
  if (!file) return <span className="dim">截图 #{id} · {list.data || list.problem ? '不可用' : '加载中'}</span>
  return (
    <button type="button" className="link plan-media-link" title={file.name} onClick={() => list.select(file.id)}>
      <img alt="" crossOrigin="use-credentials" src={previewUrl(list.id, file, user.id)} />
      <span className="truncate">{file.name}</span>
    </button>
  )
}

export function PlanEvidence({ value }: { value: string }) {
  if (isMediaLink(value)) return (
    <a className="plan-media-link" href={value} target="_blank" rel="noopener noreferrer">
      <ExternalLink size={14} />{value}
    </a>
  )
  return (
    <div className="plan-screenshots">
      {planScreenshots(value).map((id) => <PlanScreenshot key={id} id={id} />)}
    </div>
  )
}

export function usePlanEvidence(initial: string, disabled: boolean, canUpload: boolean) {
  const { user } = useApp()
  const list = useContext(PlanAttachments)!
  const original = planScreenshots(initial)
  const originalLink = original.length ? '' : initial
  const [link, setLink] = useState(originalLink)
  const [images, setImages] = useState<(number | File)[]>(original)
  const [problem, report] = useState('')
  const modified = link !== originalLink || images.length !== original.length || images.some((item, i) => item !== original[i])
  const blocked = !canUpload && images.some((item) => typeof item !== 'number')
  const invalid = blocked || (!!link.trim() && !isMediaLink(link.trim()))
  const limits = list.data?.limits ?? attachmentLimits

  function add(files: File[]) {
    if (disabled || !canUpload || !files.length) return
    if (link.trim()) return report('请先清空链接，再添加截图')
    const combined = [...list.files, ...images.filter((item) => typeof item !== 'number')]
    const bytes = combined.reduce((sum, file) => sum + file.size, 0)
    const batch = selectAttachments(files, limits, Math.max(combined.length, images.length), bytes,
      '请选择 PNG 或 JPEG 截图，视频请填写链接')
    report(batch.problem)
    if (batch.accepted.length) {
      setLink('')
      setImages([...images, ...batch.accepted])
    }
  }

  function paste(event: ClipboardEvent) {
    const { files, types } = event.clipboardData
    if (disabled || !canUpload || event.defaultPrevented || !files.length || document.querySelector('dialog[open]')) return
    // Preserve text pastes in other fields when the source also supplies a bitmap.
    if (types.includes('text/plain') && event.target instanceof Element && !event.target.closest('.plan-media')) return
    event.preventDefault()
    add(Array.from(files))
  }

  async function upload() {
    if (!images.length) return link
    const ids: number[] = []
    try {
      for (const image of images) {
        if (typeof image === 'number') {
          ids.push(image)
          continue
        }
        const file = await uploadAttachment(list.id, user.id, image).catch((error) => {
          const reason = error instanceof Error ? error.message : '上传失败，请重试'
          throw new Error(`第 ${ids.length + 1} 张截图（${image.name}）：${reason}`, { cause: error })
        })
        ids.push(file.id)
      }
      return screenshotEvidence(ids)
    } finally {
      // Keep completed uploads in place on a partial failure or a subsequent revision conflict.
      if (ids.some((id, index) => images[index] !== id)) {
        setImages([...ids, ...images.slice(ids.length)])
        list.refresh()
      }
    }
  }

  return { images, setImages, link, setLink, problem, report, modified, invalid, disabled, canUpload, blocked,
    limits, add, paste, upload }
}

export function PlanEvidenceInput({ label, max, media }: {
  label: string
  max: number
  media: ReturnType<typeof usePlanEvidence>
}) {
  const list = useContext(PlanAttachments)!
  const picker = useRef<HTMLInputElement>(null)
  const [blurred, blur] = useState(false)
  const { images, setImages, link, setLink, problem, report, invalid, disabled, limits, add } = media
  const available = list.images.filter((file) => !images.includes(file.id))
  const error = media.blocked ? '当前无权上传附件，请移除待上传截图' :
    problem || (blurred && invalid ? '请输入完整的 HTTP 或 HTTPS 链接' : '')
  return (
    <div className="field plan-field plan-wide">
      <div className="plan-caption">
        {label}
        {!!available.length && images.length < limits.count && !link && (
          <Popup name="关联缺陷截图" className="link" disabled={disabled} wide={246} align="right"
            trigger={<><Images size={14} />已有截图 ({available.length})</>}>
            {(close) => available.map((image) => (
              <MenuItem key={image.id} onClick={() => { report(''); setImages([...images, image.id]); close() }}>
                <span className="truncate" title={image.name}>{image.name}</span>
              </MenuItem>
            ))}
          </Popup>
        )}
      </div>
      <div className="plan-media" data-invalid={!!error}>
        {images.length ? <Images size={15} /> : <Link2 size={15} />}
        <input aria-label={label} inputMode="url" placeholder={media.canUpload
          ? images.length ? '继续粘贴截图' : '粘贴截图或填写链接' : images.length ? '已关联截图' : '填写链接'}
          autoComplete="off" maxLength={max} disabled={disabled} value={link} aria-invalid={!!error}
          readOnly={!!images.length} onBlur={() => blur(true)} onChange={(e) => { report(''); setLink(e.target.value) }} />
        {media.canUpload && <>
          <input type="file" hidden multiple aria-label="选择方案截图" accept=".png,.jpg,.jpeg" disabled={disabled}
            ref={picker} onChange={(e) => {
              add(Array.from(e.target.files ?? []))
              e.target.value = ''
            }} />
          <button type="button" className="link" disabled={disabled || !!link.trim()} onClick={() => picker.current?.click()}
            title="PNG 或 JPEG，每张最大 5 MB">
            <Paperclip size={14} />上传截图
          </button>
        </>}
      </div>
      {error && <small role="alert" className="plan-error">{error}</small>}
      {!!images.length && <div className="plan-screenshots">
        {images.map((image, index) => (
          <div className="plan-screenshot" key={typeof image === 'number' ? image : 'pending-' + index}>
            {typeof image === 'number' ? <div className="grow"><PlanScreenshot id={image} /></div> : <>
              <PendingImage file={image} kind={generalAttachment} />
              <span className="truncate grow" title={image.name}>{image.name}</span>
            </>}
            <IconButton name="移除方案截图" icon={X} disabled={disabled}
              onClick={() => { report(''); setImages(images.filter((_, i) => i !== index)) }} />
          </div>
        ))}
      </div>}
    </div>
  )
}
