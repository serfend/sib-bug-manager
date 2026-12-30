import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, FileText, ImageOff, LoaderCircle, X } from 'lucide-react'
import { isAttachmentImage } from '../../../../shared/attachments.mjs'
import type { ChatAttachment } from '../../../../shared/chat-types'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import type { ChatMessage, ThreadProps } from './chat-model'

export function fileSize(size: number) {
  return size >= 1048576 ? +(size / 1048576).toFixed(1) + ' MB'
    : size >= 1024 ? +(size / 1024).toFixed(1) + ' KB' : size + ' B'
}

export function Preview({ url, name, close }: { url: string; name: string; close: () => void }) {
  const view = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = view.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return createPortal(<dialog className="thread-preview" ref={view} aria-label={name} onCancel={close}
    onClick={(event) => { if (event.target === view.current) close() }}>
    <div>
      <strong className="grow truncate" title={name}>{name}</strong>
      <a href={url} download={name} aria-label="下载图片" title="下载图片"><Download size={18} /></a>
      <IconButton icon={X} name="关闭预览" onClick={close} />
    </div>
    <img src={url} alt={name} />
  </dialog>, document.body)
}

export function ThreadMedia({ id, file, fetchFile, compact }: {
  id: number; file: NonNullable<ChatMessage['file']> | ChatAttachment; fetchFile: ThreadProps['file']; compact?: boolean
}) {
  const { toast } = useApp()
  const thumbnail = useRef<HTMLButtonElement>(null)
  const [url, setUrl] = useState('')
  const [broken, fail] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, show] = useState(false)
  const image = isAttachmentImage(file.type)
  const inline = 'position' in file ? file : undefined
  const position = inline?.position
  const request = useRef(fetchFile)
  useEffect(() => { request.current = fetchFile }, [fetchFile])

  // Loading a long history must not download every image in the conversation.
  useEffect(() => {
    if (!image || !thumbnail.current) return
    let active = true, src = ''
    const lazy = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      lazy.disconnect()
      request.current(id, position).then((blob) => {
        if (!active) return
        src = URL.createObjectURL(blob)
        setUrl(src)
      }).catch(() => { if (active) fail(true) })
    }, { rootMargin: '300px' })
    lazy.observe(thumbnail.current)
    return () => {
      active = false
      lazy.disconnect()
      if (src) URL.revokeObjectURL(src)
    }
  }, [id, image, position])

  async function download() {
    setBusy(true)
    try {
      const link = document.createElement('a')
      link.href = url || URL.createObjectURL(await fetchFile(id, position))
      link.download = file.name
      link.click()
      if (!url) window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch (error) {
      toast(error instanceof Error ? error.message : '附件下载失败')
    } finally {
      setBusy(false)
    }
  }
  if (!image || broken) return (
    <button className="thread-file" data-compact={compact} title={'下载 ' + file.name} disabled={busy} onClick={download}>
      {broken ? <ImageOff size={22} /> : <FileText size={22} />}
      <span className="grow">
        <strong className="truncate">{file.name}</strong>
        <small>{fileSize(file.size)}</small>
      </span>
      {busy ? <LoaderCircle className="thread-spinner" size={16} /> : <Download size={16} />}
    </button>
  )
  const ratio = inline && inline.width / inline.height
  return <>
    <button className="thread-image" disabled={!url} ref={thumbnail} data-compact={compact}
      style={inline && ratio ? {
        width: Math.max(40, Math.min(inline.width, compact ? 166 : 280, (compact ? 114 : 210) * ratio)), aspectRatio: ratio,
      } : undefined}
      title={'预览 ' + file.name} onClick={() => show(true)}>
      {url ? <img src={url} alt={file.name} onError={() => fail(true)} /> :
        <LoaderCircle className="thread-spinner" size={18} />}
    </button>
    {preview && <Preview url={url} name={file.name} close={() => show(false)} />}
  </>
}
