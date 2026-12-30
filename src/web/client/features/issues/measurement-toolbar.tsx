import { lazy, Suspense, useId, useRef, useState } from 'react'
import { Activity, Wrench, Zap } from 'lucide-react'
import { currentOutput, generalAttachment } from '../../../../shared/attachments.mjs'
import { ChunkSkeleton } from '../../ui/chunk-skeleton'
import type { AttachmentKind } from './attachment-inputs'
import './measurement-toolbar.css'

function Unavailable() {
  return <small role="alert">工具未能加载，请保存草稿并刷新页面。</small>
}

const MeasurementChart = lazy(() => import('./measurement-chart')
  .then(({ MeasurementChart }) => ({ default: MeasurementChart }))
  .catch(() => ({ default: Unavailable })))
const DataTools = lazy(() => import('./data-tools')
  .then(({ DataTools }) => ({ default: DataTools }))
  .catch(() => ({ default: Unavailable })))

const tools = [
  { key: 'current', label: '导入电流', icon: Activity },
  { key: 'voltage', label: '导入电压', icon: Zap },
  { key: 'tools', label: '数据工具', icon: Wrench },
] as const
type Tool = typeof tools[number]['key']

export function MeasurementToolbar({ disabled, add }: {
  disabled: boolean
  add: (files: File[], kind: AttachmentKind) => boolean
}) {
  const id = useId()
  const [panel, show] = useState<{ key: Tool; file?: File }>()
  const bar = useRef<HTMLDivElement>(null)
  function close() {
    bar.current?.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.focus({ preventScroll: true })
    show(panel?.file ? { key: 'tools' } : undefined)
  }
  return (
    <div className="measurement-toolbar">
      <div className="measurement-switch" ref={bar} role="group" aria-label="数据工具栏">
        {tools.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" disabled={disabled} data-tool={key}
            aria-controls={panel?.key === key ? id : undefined} aria-expanded={panel?.key === key}
            onClick={() => panel?.key === key ? close() : show({ key })}>
            <Icon size={16} aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      {panel && <div id={id} className="measurement-panel">
        <Suspense fallback={<ChunkSkeleton label={panel.key === 'tools' ? '数据工具' : '测量图表'} layout="tool" />}>
          {(panel.key === 'tools' || panel.file) &&
            <div hidden={panel.key !== 'tools'}>
              <DataTools disabled={disabled} close={close} plot={(key, file) => show({ key, file })} />
            </div>}
          {panel.key !== 'tools' &&
            <MeasurementChart kind={panel.key} initialFile={panel.file}
              disabled={disabled} close={close}
              add={(file) => add([file], panel.key === 'current' ? currentOutput : generalAttachment)} />}
        </Suspense>
      </div>}
    </div>
  )
}
