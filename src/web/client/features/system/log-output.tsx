import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronDown, CircleAlert, CircleCheck, Copy, Download, FileJson, FileSpreadsheet, FileText,
  Files, ListFilter, type LucideIcon,
} from 'lucide-react'
import { csvText, downloadFile } from '../../core/csv'
import { MenuItem, Modal, Popup, SelectionGroup } from '../../ui/controls'
import { clock, date, fetchBatches, levels, logAccount, LogQueryError, type Entry, type Filters, type Result, type Stream } from './log-query'

const formats = {
  csv: { icon: FileSpreadsheet, label: '电子表格', mime: 'text/csv' },
  json: { icon: FileJson, label: '结构化数据', mime: 'application/json' },
  txt: { icon: FileText, label: '纯文本', mime: 'text/plain' },
}
type Format = keyof typeof formats
type Target = (row: Entry) => string
const timestamp = (time: number) => date(time) + ' ' + clock(time) + '.' + String(time % 1000).padStart(3, '0')

export function logLine(row: Entry, target: string) {
  return [timestamp(row.time), '#' + row.id, '[' + levels[row.level] + ']', row.source,
    row.ip && '发起 IP: ' + row.ip, row.login && '发起账号: ' + row.login,
    row.actor ? (row.name || '成员') + ' #' + row.actor : row.stream === 'business' ? '未验证身份' : logAccount(row),
    row.message, row.source !== 'HTTP' && target, row.source !== 'HTTP' && row.route,
    row.source !== 'HTTP' && row.status && 'HTTP ' + row.status + ' · ' + row.duration + ' ms', row.request,
  ].filter(Boolean).join('  ')
}

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)
  // The asynchronous clipboard API is unavailable on HTTP intranet installations.
  const field = document.createElement('textarea')
  const previous = document.activeElement
  field.style.cssText = 'position:fixed;inset:0;opacity:0;pointer-events:none'
  field.readOnly = true
  field.value = text
  document.body.append(field)
  try {
    field.select()
    if (!document.execCommand('copy')) throw Error()
  } finally {
    field.remove()
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
  }
}

export function useLogCopy() {
  const [manual, setManual] = useState('')
  async function copy(text: string) {
    try {
      await copyText(text)
      return true
    } catch {
      setManual(text)
      return false
    }
  }
  const fallback = manual && <Modal title="无法访问剪贴板，请手动复制" close={() => setManual('')}>
    <textarea className="log-manual" aria-label="日志文本" readOnly value={manual} onFocus={e => e.target.select()} />
  </Modal>
  return { copy, fallback }
}

function csvBatch(rows: Entry[], target: Target, first: boolean) {
  const business = rows[0].stream === 'business'
  const values = rows.map(row => [
    row.id, timestamp(row.time), levels[row.level], row.source, row.message, target(row),
    ...(business ? [] : [row.login ?? '', row.ip ?? '']), row.name ?? '', row.actor ?? '',
    row.route ?? '', row.status ?? '', row.duration ?? '', row.request ?? '',
  ])
  if (first) values.unshift([
    '日志编号', '记录时间', ...(business ? ['操作结果', '业务模块', '操作', '操作对象'] :
      ['日志级别', '日志来源', '日志内容', '关联操作', '发起账号', '发起 IP']),
    '操作人', '操作人编号', '请求接口', '响应状态', '耗时(ms)', '请求编号',
  ])
  return csvText(values)
}

function ExportMenu({ result, run }: { result: Result; run: (format: Format, all: boolean) => void }) {
  const [all, setAll] = useState(true)
  return <div className="log-export-menu">
    <div className="log-range-title"><strong>导出范围</strong>
      <small>共 {(all ? result.total : result.rows.length).toLocaleString()} 条</small>
    </div>
    <SelectionGroup className="log-scope" role="group" aria-label="导出范围">
      <button aria-pressed={all} onClick={() => setAll(true)}>全部筛选结果</button>
      <button aria-pressed={!all} onClick={() => setAll(false)}>当前页</button>
    </SelectionGroup>
    <strong>导出格式</strong>
    {(Object.keys(formats) as Format[]).map(format => {
      const { icon: Icon, label } = formats[format]
      return <button key={format} className="log-format" data-format={format} onClick={() => run(format, all)}>
        <Icon size={20} /><b>{format.toUpperCase()}</b><span>{label}</span><Download size={15} />
      </button>
    })}
  </div>
}

function Action({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return <><Icon size={16} />{label}<ChevronDown size={14} /></>
}

export function LogActions({ stream, actor, filters, result, disabled, target }: {
  stream: Stream; actor: number; filters: Filters; result?: Result; disabled: boolean; target: Target
}) {
  const active = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<{ title: string; count: number; total: number }>()
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>()
  const { copy, fallback } = useLogCopy()
  const unavailable = disabled || !result?.rows.length || !!progress
  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 3400)
    return () => clearTimeout(timer)
  }, [notice])

  async function run(format: Format | 'copy', all: boolean) {
    if (!result || unavailable || active.current) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    const name = stream === 'business' ? '业务日志' : '运维日志'
    const title = (format === 'copy' ? '复制' : '导出') + name
    const total = all ? result.total : result.rows.length
    const remote = total > result.rows.length
    setNotice(undefined)
    if (remote) setProgress({ title, count: 0, total })
    try {
      const batches = remote ? fetchBatches(actor, stream, filters, result, signal) : [result.rows]
      const file: BlobPart[] = []
      const clipboard: string[] = []
      let count = 0
      for await (const rows of batches) {
        if (signal.aborted) return
        const text = format === 'csv' ? csvBatch(rows, target, !count) :
          format === 'json' ? rows.map(row => JSON.stringify(row)).join(',\n') :
            rows.map(row => logLine(row, target(row))).join('\r\n')
        if (format === 'copy') clipboard.push(text)
        else {
          const prefix = format === 'json' ? (count ? ',\n' : '[\n') : (count ? '\r\n' : '\ufeff')
          file.push(new Blob([prefix, text]))
        }
        count += rows.length
        if (remote) setProgress({ title, count, total })
      }
      if (signal.aborted) return
      if (format === 'copy') {
        if (!await copy(clipboard.join('\r\n'))) return
      } else {
        if (format === 'json') file.push('\n]')
        const now = Date.now()
        const filename = name + '_' + date(now) + '_' + clock(now).replaceAll(':', '') + '.' + format
        downloadFile(filename, new Blob(file, { type: formats[format].mime + ';charset=utf-8' }))
      }
      setNotice({ text: (format === 'copy' ? '已复制 ' : '已导出 ') + count.toLocaleString() + ' 条' + name })
    } catch (error) {
      if (!signal.aborted) setNotice({ text: error instanceof LogQueryError ? error.message : title + '失败，请重试', error: true })
    } finally {
      active.current = null
      setProgress(undefined)
    }
  }

  const cancel = () => active.current?.abort()
  return <div className="log-actions">
    <Popup name="复制日志" tip="复制到剪贴板" align="right" wide={230} disabled={unavailable}
      className="btn" trigger={<Action icon={Copy} label="复制" />}>
      {close => result && <>
        <div className="menu-label">复制到剪贴板</div>
        <MenuItem onClick={() => { close(); run('copy', false) }}>
          <Files size={16} />当前页<small>{result.rows.length} 条</small>
        </MenuItem>
        <MenuItem onClick={() => { close(); run('copy', true) }}>
          <ListFilter size={16} />全部筛选结果<small>{result.total.toLocaleString()} 条</small>
        </MenuItem>
      </>}
    </Popup>
    <Popup name="导出日志" align="right" wide={272} disabled={unavailable}
      className="btn primary" trigger={<Action icon={Download} label="导出" />}>
      {close => result && <ExportMenu result={result} run={(format, all) => { close(); run(format, all) }} />}
    </Popup>
    {notice && createPortal(<div className="toast" data-tone={notice.error ? 'error' : 'success'} role="status">
      {notice.error ? <CircleAlert size={17} /> : <CircleCheck size={17} />}{notice.text}
    </div>, document.body)}
    {progress && <Modal small title={progress.title} close={cancel}
      footer={<button className="btn" onClick={cancel}>取消</button>}>
      <div className="log-progress" role="status">
        <progress value={progress.count} max={progress.total} />
        {progress.count.toLocaleString()} / {progress.total.toLocaleString()} 条
      </div>
    </Modal>}
    {fallback}
  </div>
}
