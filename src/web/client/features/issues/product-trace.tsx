import { useId, useMemo, useRef } from 'react'
import { Bluetooth, Boxes, Copy, ScanBarcode, X } from 'lucide-react'
import {
  hasSampleParts, productionChoice, productionTypes, sampleParts, toggleSamplePart, traceError, traceKeys, traceLabels,
} from '../../../../shared/product-trace.mjs'
import type { ProductTrace, TraceKey } from '../../../../shared/workspace-types'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import './product-trace.css'

const identifiers = {
  batchNumber: { icon: Boxes, example: 'LOT-0001' },
  bluetoothNumber: { icon: Bluetooth, example: 'BT-0012' },
  serialNumber: { icon: ScanBarcode, example: '00012345' },
}

function TraceInput({ name, value, batches, change }: {
  name: TraceKey; value: string; batches?: string[]; change: (text: string) => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const label = traceLabels[name]
  const { icon: Icon, example } = identifiers[name]
  const error = traceError(name, value)
  return <div className="field trace-field">
    <label htmlFor={id}><Icon size={14} aria-hidden="true" />{label}</label>
    <div className="trace-input">
      <input id={id} ref={input} type="text" value={value} placeholder={'如 ' + example}
        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        list={batches?.length ? id + '-options' : undefined}
        aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
        onChange={(e) => change(e.target.value)} />
      {!!value && <IconButton name={'清空' + label} icon={X} onClick={() => {
        change('')
        input.current?.focus()
      }} />}
    </div>
    {!!batches?.length && <datalist id={id + '-options'}>
      {batches.map((batch) => <option key={batch} value={batch} />)}
    </datalist>}
    {error && <small role="alert" id={id + '-error'}>{error}</small>}
  </div>
}

export function ProductTraceFields({ value, disabled, patch }: {
  value: ProductTrace; disabled: boolean; patch: (next: ProductTrace) => void
}) {
  const { project, issues } = useApp()
  const query = value.batchNumber?.trim().toLowerCase()
  const batches = useMemo(() => {
    const values = new Set<string>()
    for (const { project: id, batchNumber } of issues) {
      if (id !== project.id || !batchNumber || (query && !batchNumber.toLowerCase().includes(query))) continue
      values.add(batchNumber)
      if (values.size === 30) break
    }
    return [...values]
  }, [issues, project.id, query])
  const group = useId()
  const production = value.production ?? {}
  const { type, parts } = production
  return <fieldset className="product-trace" aria-label="产品追溯与生产制样" disabled={disabled}>
    <div className="trace-identifiers">
      {traceKeys.map((key) => <TraceInput key={key} name={key} value={value[key] ?? ''}
        batches={key === 'batchNumber' ? batches : undefined} change={(text) => patch({ [key]: text })} />)}
    </div>
    <div className="trace-heading">
      生产类型
      {type && <IconButton name="清空生产类型" icon={X} onClick={() => patch({ production: {} })} />}
    </div>
    <div className="trace-choices" role="radiogroup" aria-label="生产类型">
      {productionTypes.map((item) => <label key={item}>
        <input type="radio" name={group} value={item} checked={item === type}
          onChange={() => patch({ production: productionChoice(item, parts) })} />
        {item}
      </label>)}
    </div>
    {hasSampleParts(type) && <>
      <div className="trace-heading">制样部分</div>
      <div className="trace-choices" role="group" aria-label="制样部分">
        {sampleParts.map((part) => <label key={part}>
          <input type="checkbox" checked={parts?.includes(part) ?? false}
            onChange={() => patch({ production: toggleSamplePart(production, part) })} />
          {part}
        </label>)}
      </div>
    </>}
  </fieldset>
}

export function ProductTraceDetails({ value }: { value: ProductTrace }) {
  const { toast } = useApp()
  const { type, parts } = value.production ?? {}
  if (!type && !traceKeys.some((key) => value[key])) return null
  return <dl className="trace-details" aria-label="产品追溯与生产制样">
    {traceKeys.map((key) => {
      const text = value[key]
      if (!text) return null
      const label = traceLabels[key]
      return <div key={key}>
        <dt>{label}</dt>
        <dd>
          <span>{text}</span>
          <IconButton icon={Copy} name={'复制' + label} onClick={async () => {
            try {
              await navigator.clipboard.writeText(text)
              toast('已复制' + label)
            } catch {
              toast('复制失败，请手动复制' + label)
            }
          }} />
        </dd>
      </div>
    })}
    {type && <div><dt>生产类型</dt><dd>{type}</dd></div>}
    {!!parts?.length && <div><dt>制样部分</dt><dd>{parts.join('、')}</dd></div>}
  </dl>
}
