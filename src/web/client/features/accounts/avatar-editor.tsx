import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Check, ImagePlus, Minus, Plus, RotateCcw, Undo2 } from 'lucide-react'
import { avatarSide } from '../../../../shared/user-profile.mjs'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { request } from './session'
import './avatar-editor.css'

const centered = { x: 0, y: 0, zoom: 1 }
type Crop = typeof centered

// Positions are fractions of the crop square so resizing the dialog preserves the selection.
function constrain(image: ImageBitmap, { x, y, zoom }: Crop) {
  const scale = zoom / Math.min(image.width, image.height)
  function bound(offset: number, length: number) {
    const limit = Math.max(0, (length * scale - 1) / 2)
    return Math.max(-limit, Math.min(limit, offset))
  }
  return { x: bound(x, image.width), y: bound(y, image.height), zoom }
}

function draw(canvas: HTMLCanvasElement, image: ImageBitmap, crop: Crop) {
  const ctx = canvas.getContext('2d')!
  const side = canvas.width
  const scale = side * crop.zoom / Math.min(image.width, image.height)
  const width = image.width * scale
  const height = image.height * scale
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, side, side)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, (0.5 + crop.x) * side - width / 2, (0.5 + crop.y) * side - height / 2, width, height)
}

function thumbnail(image: ImageBitmap, crop: Crop) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = avatarSide
  const ctx = canvas.getContext('2d')!
  const radius = avatarSide / 2
  ctx.arc(radius, radius, radius, 0, Math.PI * 2)
  ctx.clip()
  draw(canvas, image, crop)
  return canvas.toDataURL('image/png').split(',')[1]
}

function CropPreview({ image, crop, update, busy }: {
  image: ImageBitmap; crop: Crop; update: (crop: Crop) => void; busy: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; start: Crop }>(null)
  useLayoutEffect(() => { draw(canvas.current!, image, crop) }, [image, crop])
  function zoomTo(value: number) {
    const zoom = Math.max(1, Math.min(4, value))
    const ratio = zoom / crop.zoom
    update(constrain(image, { zoom, x: crop.x * ratio, y: crop.y * ratio }))
  }
  return <>
    <div className="avatar-crop">
      <canvas ref={canvas} width={432} height={432} tabIndex={busy ? -1 : 0} aria-label="调整头像位置"
        onPointerDown={(e) => {
          if (busy || !e.isPrimary || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { start: crop, x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId) || busy) return
          const { start, x, y } = drag.current
          const side = e.currentTarget.clientWidth
          update(constrain(image, { zoom: start.zoom, x: start.x + (e.clientX - x) / side, y: start.y + (e.clientY - y) / side }))
        }}
        onLostPointerCapture={() => { drag.current = null }}
        onKeyDown={(e) => {
          const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
          const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
          if (busy || (!dx && !dy)) return
          e.preventDefault()
          update(constrain(image, { ...crop, x: crop.x + dx / 50, y: crop.y + dy / 50 }))
        }} />
    </div>
    <div className="avatar-zoom">
      <IconButton name="缩小头像" icon={Minus} disabled={busy || crop.zoom <= 1} onClick={() => zoomTo(crop.zoom - .2)} />
      <input type="range" min="1" max="4" step=".01" aria-label="头像缩放" disabled={busy}
        value={crop.zoom} onChange={(e) => zoomTo(e.target.valueAsNumber)} />
      <IconButton name="放大头像" icon={Plus} disabled={busy || crop.zoom >= 4} onClick={() => zoomTo(crop.zoom + .2)} />
      <small>{Math.round(crop.zoom * 100)}%</small>
      <IconButton name="重置裁剪" icon={RotateCcw} disabled={busy} onClick={() => update(centered)} />
    </div>
  </>
}

export function AvatarEditor({ member, close }: { member: Member; close: () => void }) {
  const { user, toast, refresh } = useApp()
  const [original] = useState(member)
  const [image, setImage] = useState<ImageBitmap>()
  const [crop, update] = useState(centered)
  const [removing, remove] = useState(false)
  const [over, highlight] = useState(false)
  const [error, report] = useState('')
  const [busy, run] = useSubmission()
  const input = useRef<HTMLInputElement>(null)
  const changed = original.avatar !== member.avatar
  const modified = !!image || removing
  usePageGuard({ busy, modified })
  useEffect(() => () => image?.close(), [image])
  function cancel() {
    if (canDiscard({ busy, modified })) close()
  }
  function select(file?: File) {
    if (!file) return
    void run(async () => {
      report('')
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return report('请选择 PNG、JPG 或 WebP 图片')
      if (file.size > 8 * 1024 * 1024) return report('图片不能超过 8 MB')
      try {
        const bitmap = await createImageBitmap(file)
        if (bitmap.width > 8192 || bitmap.height > 8192 || bitmap.width * bitmap.height > 32_000_000) {
          bitmap.close()
          return report('图片尺寸过大，请缩小后再试')
        }
        setImage(bitmap)
        remove(false)
        update(centered)
      } catch {
        report('无法读取图片，请重新选择')
      }
    })
  }
  function save() {
    void run(async () => {
      report('')
      try {
        await request('auth/avatar', {
          actor: user.id, id: member.id, base: original.avatar ?? null, png: image ? thumbnail(image, crop) : null,
        }, AbortSignal.timeout(15000))
        await refresh()
        close()
        toast(removing ? '已恢复默认头像' : '头像已更新')
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'AVATAR_CHANGED') await refresh()
        report(error instanceof Error && 'code' in error ? error.message : '头像保存失败，请重试')
      }
    })
  }
  const choose = () => input.current?.click()
  return createPortal(<Modal small title="修改头像" close={cancel} footer={<>
    {image ? <button className="link" disabled={busy} onClick={choose}><ImagePlus size={16} />重新选择</button> :
      original.avatar && <button className="link" disabled={busy} onClick={() => { remove(!removing); report('') }}>
        <Undo2 size={15} />{removing ? '撤销恢复' : '恢复默认头像'}
      </button>}
    <span className="grow" />
    <button className="btn" disabled={busy} onClick={cancel}>取消</button>
    <button className="btn primary" disabled={busy || !modified || changed} onClick={save}><Check size={16} />保存头像</button>
  </>}>
    <div className="avatar-editor" data-over={over} aria-busy={busy}
      onDragOver={(e) => { e.preventDefault(); highlight(true) }}
      onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) highlight(false) }}
      onDrop={(e) => { e.preventDefault(); highlight(false); select(e.dataTransfer.files[0]) }}>
      <input ref={input} hidden type="file" aria-label="上传头像" accept="image/png,image/jpeg,image/webp"
        onChange={(e) => { select(e.target.files?.[0]); e.target.value = '' }} />
      {image ? <>
        <div className="avatar-owner"><Avatar member={original} size={28} /><strong className="truncate">{original.name}</strong></div>
        <CropPreview image={image} crop={crop} update={update} busy={busy} />
      </> : <>
        <div className="avatar-current">
          <Avatar member={removing ? { ...original, avatar: undefined } : original} size={108} />
          <strong>{original.name}</strong>
        </div>
        <button type="button" className="avatar-file" onClick={choose} disabled={busy}>
          <ImagePlus size={23} />选择图片
          <small>PNG、JPG、WebP · 最大 8 MB</small>
        </button>
      </>}
      {(error || changed) ? <div role="alert">{changed ? '头像已变更，请重新打开后再试' : error}</div> :
        <small>头像对共同项目成员和管理员可见</small>}
    </div>
  </Modal>, document.body)
}

export function EditableAvatar({ member, size }: { member: Member; size: number }) {
  const [open, show] = useState(false)
  return <>
    <button className="editable-avatar" type="button" aria-label="修改头像" title="修改头像"
      aria-haspopup="dialog" onClick={() => show(true)}>
      <Avatar member={member} size={size} title="" />
      <span><Camera size={15} /></span>
    </button>
    {open && <AvatarEditor member={member} close={() => show(false)} />}
  </>
}
