import { createContext, useContext, useRef, useState } from 'react'
import { ExternalLink, Images, Link2, Paperclip, X } from 'lucide-react'
import { generalAttachment } from '../../../../shared/attachments.mjs'
import { isMediaLink, planScreenshot } from '../../../../shared/verification-plan.mjs'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Popup } from '../../ui/controls'
import { attachmentLimits, PendingImage, previewUrl, type useIssueAttachments } from './attachments'

export const PlanAttachments = createContext<ReturnType<typeof useIssueAttachments> | null>(null)

export function PlanEvidence({ value }: { value: string }) {
  const { user } = useApp()
  const list = useContext(PlanAttachments)!
  if (isMediaLink(value)) return (
    <a className="plan-media-link" href={value} target="_blank" rel="noopener noreferrer">
      <ExternalLink size={14} />{value}
    </a>
  )
  const id = planScreenshot(value)
  const file = list.images.find((item) => item.id === id)
  if (!file) return <span className="dim">截图 #{id} · {list.data || list.problem ? '不可用' : '加载中'}</span>
  return (
    <button type="button" className="link plan-media-link" title={file.name} onClick={() => list.select(file.id)}>
      <img alt="" crossOrigin="use-credentials" src={previewUrl(list.id, file, user.id)} />
      <span className="truncate">{file.name}</span>
    </button>
  )
}

export function PlanEvidenceInput({ label, max, value, file, disabled, onChange }: {
  label: string
  max: number
  value: string
  file?: File
  disabled: boolean
  onChange: (value: string, file?: File) => void
}) {
  const list = useContext(PlanAttachments)!
  const picker = useRef<HTMLInputElement>(null)
  const [problem, report] = useState('')
  const [blurred, blur] = useState(false)
  const selected = file || planScreenshot(value)
  const invalid = !!value.trim() && !selected && !isMediaLink(value.trim())
  const error = problem || (blurred && invalid ? '请输入完整的 HTTP 或 HTTPS 链接' : '')
  function choose(next: string, image?: File) {
    report('')
    blur(false)
    onChange(next, image)
  }
  function pick(image: File) {
    if (!/\.(png|jpe?g)$/i.test(image.name)) return report('请选择 PNG 或 JPEG 截图，视频请填写链接')
    if (image.size > attachmentLimits.file) return report('截图不能超过 5 MB')
    choose('', image)
  }
  return (
    <div className="field plan-field plan-wide">
      <div className="plan-caption">
        {label}
        {!!list.images.length && !selected && !value && (
          <Popup name="关联缺陷截图" className="link" disabled={disabled} wide={246} align="right"
            trigger={<><Images size={14} />已有截图 ({list.images.length})</>}>
            {(close) => list.images.map((image) => (
              <MenuItem key={image.id} onClick={() => { choose('attachment:' + image.id); close() }}>
                <span className="truncate" title={image.name}>{image.name}</span>
              </MenuItem>
            ))}
          </Popup>
        )}
      </div>
      <div className="plan-media" data-invalid={!!error} onPaste={(event) => {
        const image = event.clipboardData.files[0]
        if (!disabled && image) {
          event.preventDefault()
          pick(image)
        }
      }}>
        {selected ? <>
          {file ? <>
            <PendingImage file={file} kind={generalAttachment} />
            <span className="truncate grow" title={file.name}>{file.name}</span>
          </> : <div className="grow"><PlanEvidence value={value} /></div>}
          <IconButton name="移除方案截图" icon={X} disabled={disabled} onClick={() => choose('')} />
        </> : <>
          <Link2 size={15} />
          <input aria-label={label} inputMode="url" placeholder="截图或视频链接" autoComplete="off"
            maxLength={max} disabled={disabled} value={value} aria-invalid={!!error}
            onBlur={() => blur(true)} onChange={(e) => { report(''); onChange(e.target.value) }} />
          <input type="file" hidden aria-label="选择方案截图" accept=".png,.jpg,.jpeg" disabled={disabled}
            ref={picker} onChange={(e) => {
              const image = e.target.files?.[0]
              e.target.value = ''
              if (image) pick(image)
            }} />
          <button type="button" className="link" disabled={disabled || !!value} onClick={() => picker.current?.click()}
            title="PNG 或 JPEG，最大 5 MB">
            <Paperclip size={14} />上传截图
          </button>
        </>}
      </div>
      {error && <small role="alert" className="plan-error">{error}</small>}
    </div>
  )
}
