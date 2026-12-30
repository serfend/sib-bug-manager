/// <reference types="vite/client" />
import { useEffect, useRef, useState } from 'react'
import { Activity, Download, FileText, FileUp, Trash2, Wrench, X, Zap } from 'lucide-react'
import { IconButton } from '../../ui/controls'
import { defaultUnits, exampleLog } from './data-cleaner.mjs'
import cleanerSource from './data-cleaner.mjs?raw'
import { csvFile, csvTemplate, jsonlTemplate, offlinePage } from './data-downloads.mjs'
import type { Conversion } from './data-worker'
import { TeamTools } from './team-tools'
import './data-tools.css'

type Kind = 'current' | 'voltage'
type Props = { disabled: boolean; close: () => void; plot: (kind: Kind, file: File) => void }
const channels = [
  { key: 'current', label: '电流', icon: Activity, units: ['mA', 'A', 'μA'] },
  { key: 'voltage', label: '电压', icon: Zap, units: ['V', 'mV', 'μV'] },
] as const
const fields = [{ key: 'time', label: '时间', units: ['s', 'ms', 'μs'] }, ...channels] as const

function download(file: File) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(file)
  link.href = url
  link.download = file.name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

function Preview({ data }: { data: NonNullable<Conversion['data']> }) {
  const visible = channels.filter(({ key }) => data[key])
  return <>
    <div className="data-summary" role="status">
      <strong>{data.format} · 有效 {data.rows.length} 条</strong>
      {!!data.skipped && <span>跳过 {data.skipped} 条</span>}
      {!!data.invalid && <span>无效字段 {data.invalid} 个</span>}
      {!data.timed && <span>时间不完整，按序号绘图</span>}
    </div>
    <table aria-label="清洗预览（前 3 条）">
      <thead><tr>
        <th>{data.timed ? '时间 (s)' : '采样序号'}</th>
        {visible.map(({ key, label }) => <th key={key}>{label} ({defaultUnits[key]})</th>)}
      </tr></thead>
      <tbody>{data.rows.slice(0, 3).map((row) => (
        <tr key={row.sample}>
          <td>{data.timed ? row.time : row.sample}</td>
          {visible.map(({ key }) => <td key={key}>{row[key] ?? '–'}</td>)}
        </tr>
      ))}</tbody>
    </table>
  </>
}

function useConversion(source: string | File | undefined, units: typeof defaultUnits) {
  const [result, receive] = useState<Conversion & { source: string | File; units: typeof defaultUnits }>()
  const editing = typeof source === 'string'
  const empty = source == null || (editing && !source.trim())
  useEffect(() => {
    receive(undefined)
    if (empty) return
    let worker: Worker | undefined
    const finish = (value: Conversion) => {
      worker?.terminate()
      receive({ ...value, source, units })
    }
    const fail = () => finish({ error: '无法启动数据处理，请刷新后重试' })
    const timer = window.setTimeout(() => {
      try {
        worker = new Worker(new URL('./data-worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = (event: MessageEvent<Conversion>) => finish(event.data)
        worker.onerror = fail
        worker.postMessage({ source, units })
      } catch {
        fail()
      }
    }, editing ? 180 : 0)
    return () => {
      window.clearTimeout(timer)
      worker?.terminate()
    }
  }, [source, units, editing, empty])
  const latest = result && result.source === source && result.units === units ? result : undefined
  return { data: latest?.data, error: latest?.error, reading: !empty && !latest }
}

export function DataTools({ disabled, close, plot }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, drag] = useState(false)
  const [problem, report] = useState('')
  const [source, setSource] = useState<File | string>()
  const [units, setUnits] = useState(defaultUnits)
  const { data, error, reading } = useConversion(source, units)
  const editing = typeof source === 'string'
  const name = editing ? '' : source?.name || ''

  function change(value?: File | string) {
    report('')
    setSource(value)
  }

  function open(files: FileList) {
    if (disabled || !files.length) return
    if (files.length !== 1) return report('请一次选择一个原始数据文件')
    change(files[0])
  }

  return (
    <section className={'data-tools' + (dragging ? ' dragging' : '')} aria-label="原始数据处理"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
        drag(!disabled)
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) drag(false)
      }}
      onDrop={(e) => {
        drag(false)
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        open(e.dataTransfer.files)
      }}
      onPaste={(e) => {
        // The surrounding dialog otherwise treats clipboard files as issue attachments.
        e.stopPropagation()
        if (disabled) return
        if (e.clipboardData.files.length) {
          e.preventDefault()
          open(e.clipboardData.files)
        } else if (!(e.target instanceof HTMLTextAreaElement)) {
          const text = e.clipboardData.getData('text/plain')
          if (text) {
            e.preventDefault()
            change(text)
          }
        }
      }}
    >
      <div className="data-head">
        <Wrench size={16} aria-hidden="true" />
        <strong>原始数据处理</strong>
        <small className="grow">仅本地</small>
        {!source && <button type="button" className="link" disabled={disabled} onClick={() => change(exampleLog)}>载入示例</button>}
        <button type="button" className="link" disabled={disabled} onClick={() => editing ? input.current?.click() : change('')}>
          {editing ? '选择文件' : '粘贴文本'}
        </button>
        {source != null && <IconButton name="清空数据" icon={Trash2} disabled={disabled} onClick={() => change()} />}
        <IconButton name="关闭数据工具" icon={X} onClick={close} />
      </div>
      <input type="file" hidden ref={input} disabled={disabled} aria-label="选择原始数据文件"
        accept=".txt,.log,.json,.jsonl,.ndjson,.csv,.tsv"
        onChange={(e) => {
          if (e.target.files) open(e.target.files)
          e.target.value = ''
        }} />
      {editing ? (
        <textarea autoFocus rows={3} disabled={disabled} aria-label="原始数据文本" spellCheck={false}
          placeholder={exampleLog} value={source} onChange={(e) => change(e.target.value)} />
      ) : (
        <button type="button" className="data-file" disabled={disabled} onClick={() => input.current?.click()}>
          {source ? <>
            <FileText size={16} /><span className="truncate" title={source.name}>{source.name}</span>
          </> : <>
            <span><FileUp size={16} />{dragging ? '松开处理文件' : '选择或拖入文件'}</span>
            <small>LOG、TXT、JSON、JSONL、CSV、TSV · UTF-8 · ≤ 5 MB</small>
          </>}
        </button>
      )}
      {source && <div className="data-units">
        <small>缺省单位</small>
        {fields.map(({ key, label, units: options }) => (
          <label key={key}>{label}
            <select aria-label={label + '缺省单位'} disabled={disabled} value={units[key]}
              onChange={(e) => setUnits({ ...units, [key]: e.target.value })}>
              {options.map((unit) => <option key={unit}>{unit}</option>)}
            </select>
          </label>
        ))}
      </div>}
      {reading && <small role="status">正在清洗数据…</small>}
      {(problem || error) && <div role="alert" className="data-error">{problem || error}</div>}
      {data && <>
        <Preview data={data} />
        <div className="data-output">
          <button type="button" className="btn primary" disabled={disabled}
            onClick={() => download(csvFile(data, name))}>
            <Download size={15} />下载 CSV
          </button>
          {channels.map(({ key, label, icon: Icon }) => (
            <button key={key} type="button" className="btn" data-channel={key} disabled={disabled || data[key] < 2}
              title={data[key] < 2 ? '绘图至少需要 2 个有效' + label + '值' : undefined}
              onClick={() => plot(key, csvFile(data, name, key))}>
              <Icon size={15} />绘制{label}
            </button>
          ))}
        </div>
      </>}
      <div className="data-downloads">
        <button type="button" className="link" disabled={disabled}
          onClick={() => download(new File(['\ufeff', csvTemplate], '测量模板.csv', { type: 'text/csv;charset=utf-8' }))}>
          <Download size={14} />CSV 模板
        </button>
        <button type="button" className="link" disabled={disabled}
          onClick={() => download(new File([jsonlTemplate], '测量模板.jsonl', { type: 'application/x-ndjson' }))}>
          <Download size={14} />JSONL 模板
        </button>
        <button type="button" className="link" disabled={disabled} title="离线转换日志、JSON、JSONL 为 CSV"
          onClick={() => download(new File([offlinePage(cleanerSource)], 'SibTrack-离线数据清洗.html', { type: 'text/html;charset=utf-8' }))}>
          <Download size={14} />离线工具 (HTML)
        </button>
      </div>
      <TeamTools disabled={disabled} />
    </section>
  )
}
