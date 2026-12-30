import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Activity, ChevronDown, Download, FileUp, Paperclip, X, Zap } from 'lucide-react'
import { IconButton, MenuItem, Popup } from '../../ui/controls'
import { measurementFormatNames, measurementFormats, measurementTemplate } from './measurement-formats.mjs'
import { formatReading, paintMeasurement } from './measurement-plot'
import {
  chartTitles, measurementAxes, measurementFilename, measurementSeries, measurementUnits,
  type MeasurementKind, type MeasurementTable,
} from './measurement-series.mjs'
import './measurement-chart.css'

type ChartProps = {
  kind: MeasurementKind
  disabled: boolean
  initialFile?: File
  add: (file: File) => boolean
  close: () => void
}
type ImportResult = { file: File; table?: MeasurementTable; error?: string }
const acceptedFiles = measurementFormats.map(({ extension }) => '.' + extension).join(',')

function download(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function MeasurementChart({ initialFile, ...props }: ChartProps) {
  const { kind, disabled, close } = props
  const title = chartTitles[kind]
  const Icon = kind === 'current' ? Activity : Zap
  const input = useRef<HTMLInputElement>(null)
  const [file, select] = useState(initialFile)
  const [result, receive] = useState<ImportResult>()
  const [dragging, drag] = useState(false)
  const [dropError, report] = useState('')
  const loading = file && file !== result?.file

  useEffect(() => { select(initialFile); report('') }, [initialFile])
  useEffect(() => {
    receive(undefined)
    if (!file) return
    const fail = () => receive({ file, error: '数据解析失败，请重新选择文件' })
    try {
      const worker = new Worker(new URL('./measurement-worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<Omit<ImportResult, 'file'>>) => {
        receive({ file, ...data })
        worker.terminate()
      }
      worker.onerror = () => { fail(); worker.terminate() }
      worker.postMessage(file)
      return () => worker.terminate()
    } catch {
      fail()
    }
  }, [file])

  function choose(files: FileList | null) {
    if (disabled || !files?.length) return
    report(files.length > 1 ? '一次只能导入一个数据文件' : '')
    select(files.length === 1 ? files[0] : undefined)
  }

  return <div className="measurement-chart" role="group" aria-label={title} data-kind={kind}
    onDragOver={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
      drag(!disabled)
    }}
    onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) drag(false)
    }}
    onDrop={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      drag(false)
      choose(event.dataTransfer.files)
    }}>
    <div className="measurement-heading">
      <Icon size={16} aria-hidden="true" />
      <strong className="grow">{title}</strong>
      <Popup name="下载示例" className="link" align="right" disabled={disabled}
        trigger={<><Download size={14} />下载示例<ChevronDown size={14} /></>}>
        {(dismiss) => measurementFormats.map((format) => (
          <MenuItem key={format.extension} disabled={disabled} onClick={() => {
            download(measurementTemplate(kind, format))
            dismiss()
          }}>
            {format.extension.toUpperCase()} 模板<small>{format.label}</small>
          </MenuItem>
        ))}
      </Popup>
      <IconButton name={'关闭' + title} icon={X} onClick={close} />
    </div>
    <input ref={input} type="file" hidden accept={acceptedFiles} disabled={disabled}
      aria-label={'选择' + title + '数据文件'} onChange={(event) => {
        choose(event.target.files)
        event.target.value = ''
      }} />
    <button type="button" className="measurement-source" data-dragging={dragging} disabled={disabled}
      onClick={() => input.current?.click()}>
      {file ? <>
        <FileUp size={16} aria-hidden="true" />
        <span className="grow truncate" title={file.name}>{file.name}</span>
        <span>更换文件</span>
      </> : <>
        <span><FileUp size={16} aria-hidden="true" />选择数据文件</span>
        <small>{measurementFormatNames} · ≤ 10 MB</small>
      </>}
    </button>
    {loading ? <small role="status">正在解析数据…</small> :
      dropError || result?.error ? <div className="evidence-error" role="alert">{dropError || result?.error}</div> :
      result?.table && file && <MeasurementPreview key={kind} {...props} table={result.table} file={file} />}
  </div>
}

function MeasurementPreview({ table, file, kind, disabled, add, close }: ChartProps & {
  table: MeasurementTable; file: File
}) {
  const { columns } = table
  const quantity = kind === 'current' ? '电流' : '电压'
  const axes = measurementAxes(table, kind)
  const [x, setX] = useState(axes.x)
  const [y, setY] = useState(axes.y)
  const units = measurementUnits[kind]
  const [unit, setUnit] = useState(columns[y]?.unit || units[0])
  const series = useMemo(() => y >= 0 ? measurementSeries(table, x, y, unit) : undefined, [table, x, y, unit])
  const canvas = useRef<HTMLCanvasElement>(null)
  const [png, ready] = useState<File>()
  const [error, report] = useState('')
  const option = (i: number) => <option key={i} value={i}>
    {columns[i].name ? (i + 1) + '. ' + columns[i].name : '第 ' + (i + 1) + ' 列'}
  </option>

  useLayoutEffect(() => {
    ready(undefined)
    report('')
    if (!canvas.current || !series?.points) return
    let active = true
    try {
      paintMeasurement(canvas.current, kind, series)
      canvas.current.toBlob((blob) => {
        if (!active) return
        if (!blob?.size) report('PNG 生成失败，请重试')
        else ready(new File([blob], measurementFilename(file.name, kind), { type: 'image/png' }))
      }, 'image/png')
    } catch {
      report('图表绘制失败，请重试')
    }
    return () => { active = false }
  }, [series, kind, file])

  if (!series) return <div role="alert" className="evidence-error">未找到包含至少两个有效数值的{quantity}列</div>
  return <>
    <div className="measurement-fields">
      <label>横轴<select disabled={disabled} value={x} onChange={(event) => setX(Number(event.target.value))}>
        <option value={-1}>采样序号</option>
        {columns.map((col, i) => i !== y && col.count >= 2 && option(i))}
      </select></label>
      <label>{quantity}列<select disabled={disabled} value={y} onChange={(event) => {
        const next = Number(event.target.value)
        if (next === x) setX(-1)
        setY(next)
        setUnit(columns[next].unit || units[0])
      }}>{axes.choices.map(option)}</select></label>
      <label>{columns[y].unit ? '图表单位' : '数据单位'}
        <select disabled={disabled} value={unit} onChange={(event) => setUnit(event.target.value)}>
          {units.map((u) => <option key={u}>{u}</option>)}
        </select>
      </label>
    </div>
    {(series.error || error) && <div role="alert" className="evidence-error">{series.error || error}</div>}
    {series.points && <>
      <canvas ref={canvas} role="img" aria-label={chartTitles[kind] + '预览，单位 ' + unit + '，横轴 ' + series.xLabel} />
      <div className="measurement-stats" role="status">
        <span>{series.count.toLocaleString()} 个采样点</span>
        <span>最小 {formatReading(series.min)}</span>
        <span>最大 {formatReading(series.max)}</span>
        <span>均值 {formatReading(series.average)} {unit}</span>
        {series.skipped > 0 && <span className="measurement-skipped">已跳过 {series.skipped} 行无效数据</span>}
      </div>
      <div className="measurement-actions">
        <button type="button" className="btn" disabled={disabled || !png} onClick={() => png && download(png)}>
          <Download size={15} />下载 PNG
        </button>
        <button type="button" className="btn primary" disabled={disabled || !png}
          onClick={() => { if (png && add(png)) close() }}>
          <Paperclip size={15} />添加为附件
        </button>
      </div>
    </>}
  </>
}
