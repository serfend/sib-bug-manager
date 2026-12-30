import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, Check, Download, FileArchive, FileCog, FileSpreadsheet, FileText, FileUp, PackageOpen,
  Pencil, RefreshCw, Search, Trash2, Undo2, Upload, X,
} from 'lucide-react'
import { isAdmin } from '../../../../shared/permissions.mjs'
import { toolFileError, toolLimits, toolTypes } from '../../../../shared/team-tools.mjs'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { relative, stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { deleteTool, downloadTool, listTools, saveTool, type Tool, type ToolDraft } from './team-tools-api'
import './team-tools.css'

const bytes = (size: number) => size >= 1048576 ? +(size / 1048576).toFixed(1) + ' MB'
  : size >= 1024 ? +(size / 1024).toFixed(1) + ' KB' : size + ' B'
const fileTitle = (name: string) => name.replace(/\.[^.]+$/, '').slice(0, toolLimits.title)
const failure = (err: unknown) => err instanceof DOMException && err.name === 'TimeoutError'
  ? '上传分片超时，请重新上传' : err instanceof Error && !(err instanceof TypeError)
    ? err.message : '网络连接失败，请稍后重试'

function FileMark({ name }: { name: string }) {
  const Icon = /\.(zip|7z|rar)$/i.test(name) ? FileArchive : /\.(exe|msi)$/i.test(name) ? FileCog :
    /\.(csv|xlsx)$/i.test(name) ? FileSpreadsheet : FileText
  return <span className={'tool-mark' + (Icon === FileSpreadsheet ? ' sheet' : Icon === FileArchive ? ' archive' : '')}>
    <Icon size={19} aria-hidden="true" />
  </span>
}

function ToolEditor({ draft, change, disabled, saving, cancel, save, report }: {
  draft: ToolDraft
  change: (value: ToolDraft) => void
  disabled: boolean
  saving: boolean
  cancel: () => void
  save: () => void
  report: (message: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, drag] = useState(false)
  const { title, version, description, tool, file } = draft
  const filename = file?.name || tool?.filename

  function select(files: FileList | null) {
    if (!files?.length || disabled) return
    if (files.length !== 1) return report('请一次选择一个文件')
    const next = files[0]
    const error = toolFileError(next.name, next.size)
    if (error) return report(error)
    report('')
    const auto = !title.trim() || (!tool && file && title === fileTitle(file.name))
    change({ ...draft, title: auto ? fileTitle(next.name) : title, file: next })
  }

  return <div className="tool-editor" role="group" aria-label={tool ? '编辑工具' : '上传工具'}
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
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      e.stopPropagation()
      drag(false)
      select(e.dataTransfer.files)
    }}
    onPaste={(e) => {
      if (!e.clipboardData.files.length) return
      e.preventDefault()
      e.stopPropagation()
      select(e.clipboardData.files)
    }}>
    <div className="tool-line">
      <IconButton icon={ArrowLeft} name="返回工具列表" onClick={cancel} disabled={saving} />
      <strong className="grow">{tool ? '编辑工具' : '上传工具'}</strong>
      <small>所有团队成员可下载</small>
    </div>
    <input type="file" hidden ref={input} aria-label="选择工具文件" disabled={disabled}
      accept={toolTypes.map((ext) => '.' + ext).join(',')}
      onChange={(e) => { select(e.target.files); e.target.value = '' }} />
    <div className="tool-line">
      <button type="button" className="tool-source grow" disabled={disabled} data-dragging={dragging}
        title={toolTypes.join('、').toUpperCase()} onClick={() => input.current?.click()}>
        {filename ? <>
          <FileMark name={filename} />
          <span className="grow truncate" title={filename}>{filename}</span>
          <small>{bytes(file?.size ?? tool?.size ?? 0)}</small>
          <span>更换</span>
        </> : <>
          <FileUp size={18} />
          <span>{dragging ? '松开选择文件' : '选择或拖入工具文件'}</span>
          <small>ZIP、7Z、RAR、EXE、MSI、表格及文档 · ≤ 32 MB</small>
        </>}
      </button>
      {file && <IconButton name={tool ? '恢复原文件' : '移除文件'} icon={tool ? Undo2 : X} disabled={disabled}
        onClick={() => change({ ...draft, file: undefined })} />}
    </div>
    <div className="tool-fields">
      <label>工具名称
        <input type="text" autoComplete="off" aria-required="true" value={title} placeholder="例如：串口日志分析器"
          disabled={disabled} maxLength={toolLimits.title} onChange={(e) => change({ ...draft, title: e.target.value })} />
      </label>
      <label>版本
        <input type="text" autoComplete="off" value={version} placeholder="选填，如 1.0"
          disabled={disabled} maxLength={toolLimits.version} onChange={(e) => change({ ...draft, version: e.target.value })} />
      </label>
    </div>
    <label>工具说明
      <textarea rows={2} value={description} placeholder="选填，可注明用途、适用系统和版本变化"
        disabled={disabled} maxLength={toolLimits.description} onChange={(e) => change({ ...draft, description: e.target.value })} />
    </label>
    <div className="tool-line">
      <small className="grow">{tool && file ? '保存后将替换原文件' : ''}</small>
      <button type="button" className="btn" disabled={saving} onClick={cancel}>取消</button>
      <button type="button" className="btn primary" disabled={disabled || !title.trim() || !filename} onClick={save}>
        {tool ? <Check size={15} /> : <Upload size={15} />}
        {saving ? '正在保存…' : tool ? '保存修改' : '上传并发布'}
      </button>
    </div>
  </div>
}

export function TeamTools({ close, disabled = false }: { close?: () => void; disabled?: boolean }) {
  const { user, toast } = useApp()
  const admin = isAdmin(user)
  const [tools, setTools] = useState<Tool[]>()
  const [generation, refresh] = useState(0)
  const [query, search] = useState('')
  const [error, report] = useState('')
  const [draft, edit] = useState<ToolDraft>()
  const [removing, remove] = useState<Tool>()
  const [downloading, download] = useState('')
  const [busy, run] = useSubmission()
  const locked = busy || disabled
  const guard = { busy, modified: !!draft && (!!draft.file || draft.title !== (draft.tool?.title ?? '') ||
    draft.version !== (draft.tool?.version ?? '') || draft.description !== (draft.tool?.description ?? '')) }
  // The issue editor owns the page guard for its embedded copy.
  usePageGuard(close ? guard : undefined)
  useEffect(() => {
    const controller = new AbortController()
    setTools(undefined)
    remove(undefined)
    report('')
    listTools(user.id, controller.signal).then((items) => {
      if (!controller.signal.aborted) setTools(items)
    }).catch((err) => {
      if (!controller.signal.aborted) report(failure(err))
    })
    return () => controller.abort()
  }, [user.id, generation])

  function start(tool?: Tool) {
    report('')
    remove(undefined)
    edit({ tool, title: tool?.title ?? '', version: tool?.version ?? '', description: tool?.description ?? '' })
  }

  function act(action: () => Promise<void>) {
    if (locked) return
    report('')
    void run(async () => {
      try { await action() }
      catch (err) { report(failure(err)) }
      finally { download('') }
    })
  }

  const term = query.trim().toLowerCase()
  const visible = tools?.filter((item) => [item.title, item.filename, item.version, item.description]
    .some((text) => text.toLowerCase().includes(term)))
  const used = tools?.reduce((sum, item) => sum + item.size, 0) || 0
  const loading = !tools && !error
  const content = <div className={'team-tools' + (close ? '' : ' embedded')} data-admin={admin}>
    {draft && admin ? <ToolEditor draft={draft} change={edit} disabled={locked} saving={busy} report={report}
      cancel={() => { if (canDiscard(guard)) { edit(undefined); report('') } }}
      save={() => act(async () => {
        const saved = await saveTool(user.id, draft)
        setTools([saved, ...(tools ?? []).filter((item) => item.id !== saved.id)])
        edit(undefined)
        search('')
        toast(draft.tool ? '工具已更新' : '工具已发布')
      })} /> : <>
      <div className="tool-line">
        <PackageOpen size={17} aria-hidden="true" />
        <strong className="grow">团队工具{tools && ' · ' + tools.length}</strong>
        <IconButton icon={RefreshCw} name="刷新工具列表" disabled={locked || loading}
          onClick={() => refresh((value) => value + 1)} />
        {admin && <button type="button" className="btn primary" disabled={locked || !tools}
          onClick={() => start()}><Upload size={15} />上传工具</button>}
      </div>
      {tools && (!!close || tools.length > 3 || query) && tools.length > 0 &&
        <div className="tool-filter">
          <Search size={15} aria-hidden="true" />
          <input type="text" aria-label="搜索团队工具" placeholder="搜索工具名、文件名、版本或说明"
            value={query} disabled={locked} onChange={(e) => { search(e.target.value); remove(undefined) }} />
          {query && <IconButton icon={X} name="清空工具搜索" onClick={() => search('')} />}
        </div>}
      {loading ? <small role="status">正在读取团队工具…</small> : visible && !visible.length ?
        <div className="tool-empty">
          {close && <PackageOpen size={30} aria-hidden="true" />}
          {term ? '未找到匹配的工具' : '暂无团队工具'}
          {term && <button className="link" type="button" onClick={() => search('')}>清空搜索</button>}
        </div> : null}
      {!!visible?.length && <ul className="tool-list" aria-label="团队工具列表">
        {visible.map((tool) => <li key={tool.id}>
          <FileMark name={tool.filename} />
          <div className="grow">
            <div className="tool-name"><strong>{tool.title}</strong>{tool.version && <span>{tool.version}</span>}</div>
            {tool.description && <div className="tool-description">{tool.description}</div>}
            <small className="tool-meta" title={tool.publisher + ' · ' + stamp(tool.updated)}>
              {tool.filename} · {bytes(tool.size)} · {relative(tool.updated)}
            </small>
          </div>
          <div className="tool-buttons">
            <IconButton name={'下载 ' + tool.title} icon={Download} disabled={locked}
              onClick={() => act(async () => {
                download(tool.id)
                await downloadTool(user.id, tool)
              })} />
            {admin && <>
              <IconButton name={'编辑 ' + tool.title} icon={Pencil} disabled={locked} onClick={() => start(tool)} />
              <IconButton name={'删除 ' + tool.title} icon={Trash2} disabled={locked}
                onClick={() => { report(''); remove(tool) }} />
            </>}
          </div>
          {downloading === tool.id && <small className="tool-wide" role="status">正在下载…</small>}
          {admin && removing?.id === tool.id && removing.rev === tool.rev && <div className="tool-wide tool-line tool-confirm">
            <span className="grow">删除「{tool.title}」后所有成员将无法下载，且无法恢复。</span>
            <button type="button" className="btn" disabled={busy} onClick={() => remove(undefined)}>取消</button>
            <button type="button" className="btn" disabled={locked} onClick={() => act(async () => {
              await deleteTool(user.id, tool)
              setTools(tools?.filter((item) => item.id !== tool.id))
              remove(undefined)
              toast('工具已删除')
            })}>确认删除</button>
          </div>}
        </li>)}
      </ul>}
      {admin && tools && !!close && <div className="tool-capacity">
        <meter min={0} max={toolLimits.total} value={used} aria-label="工具存储用量" />
        <small>{bytes(used)} / {bytes(toolLimits.total)}</small>
      </div>}
    </>}
    {error && <div role="alert" className="tool-error">{error}</div>}
  </div>
  if (!close) return content
  return <Modal title={admin ? '工具管理' : '工具下载'} close={() => { if (canDiscard(guard)) close() }}>
    {content}
  </Modal>
}
