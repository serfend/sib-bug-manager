import { useEffect, useId, useRef, useState } from 'react'
import { Activity, Paperclip } from 'lucide-react'
import { attachmentLabel, currentOutput, generalAttachment } from '../../../../shared/attachments.mjs'

export type AttachmentKind = typeof generalAttachment | typeof currentOutput

export function AttachmentInputs({
  busy,
  add,
}: {
  busy: boolean
  add: (files: File[], kind: AttachmentKind) => void
}) {
  const formatsId = useId()
  const regular = useRef<HTMLInputElement>(null)
  const chart = useRef<HTMLInputElement>(null)
  const chartButton = useRef<HTMLButtonElement>(null)
  const [dragging, drag] = useState<AttachmentKind>()

  useEffect(() => {
    const dialog = regular.current?.closest('[role=dialog]')
    const canDrop = (target: EventTarget | null) =>
      target instanceof Node && dialog?.contains(target) && !document.querySelector('dialog[open]')
    // Only an explicit drop or paste on the chart button changes the dialog-wide default.
    const kindFor = (target: EventTarget | null) =>
      target instanceof Node && chartButton.current?.contains(target) ? currentOutput : generalAttachment
    function paste(e: ClipboardEvent) {
      const files = e.clipboardData?.files
      if (e.defaultPrevented || !files?.length || !canDrop(e.target)) return
      e.preventDefault()
      add(Array.from(files), kindFor(e.target))
    }
    function dragOver(e: DragEvent) {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      const over = canDrop(e.target) && !busy
      e.dataTransfer.dropEffect = over ? 'copy' : 'none'
      drag(over ? kindFor(e.target) : undefined)
    }
    function leave(e: DragEvent) {
      if (!canDrop(e.relatedTarget)) drag(undefined)
    }
    function drop(e: DragEvent) {
      drag(undefined)
      if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      if (canDrop(e.target)) add(Array.from(e.dataTransfer.files), kindFor(e.target))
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
  }, [busy, add])

  function picker(kind: AttachmentKind) {
    const isChart = kind === currentOutput
    const input = isChart ? chart : regular
    const Icon = isChart ? Activity : Paperclip
    const label = attachmentLabel(kind)
    return (
      <>
        <input
          hidden
          ref={input}
          type="file"
          aria-label={'选择' + label}
          multiple
          accept={isChart ? '.png,.jpg,.jpeg' : '.png,.jpg,.jpeg,.txt,.log'}
          disabled={busy}
          onChange={(e) => {
            add(Array.from(e.target.files ?? []), kind)
            e.target.value = ''
          }}
        />
        <button
          ref={isChart ? chartButton : undefined}
          type="button"
          className={'evidence-add' + (dragging === kind ? ' dragging' : '')}
          data-kind={kind}
          aria-label={'添加' + label}
          aria-describedby={formatsId + kind}
          title={isChart ? '选择、拖放或粘贴电流波形、曲线图截图' : '选择或拖放文件，也可直接粘贴截图'}
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <span>
            <Icon size={16} aria-hidden="true" />
            {dragging === kind && '松开'}添加{label}
          </span>
          <small id={formatsId + kind}>{isChart ? 'PNG、JPEG' : 'PNG、JPEG、TXT、LOG'}</small>
        </button>
      </>
    )
  }

  return (
    <div className="evidence-inputs">
      {picker(generalAttachment)}
      {picker(currentOutput)}
    </div>
  )
}
