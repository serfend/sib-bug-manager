import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, Check, FileUp, Link2, PackageOpen, Pencil, Plus, Search, Trash2, Undo2, Upload, UsersRound, X,
} from 'lucide-react'
import { isAdmin } from '../../../../shared/permissions.mjs'
import { toolFileError, toolLimits, toolLinkError, toolTypes } from '../../../../shared/team-tools.mjs'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { relative, stamp } from '../../core/time'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { deleteTool, downloadTool, listTools, saveTool, type Tool, type ToolDraft } from './team-tools-api'
import { bytes, FileMark } from './tool-file'
import { ToolCatalog } from '../system/tool-catalog'
import './team-tools.css'

const fileTitle = (name: string) => name.replace(/\.[^.]+$/, '').slice(0, toolLimits.title)
const failure = (err: unknown) => err instanceof DOMException && err.name === 'TimeoutError'
  ? '上传分片超时，请重新上传' : err instanceof Error && !(err instanceof TypeError)
    ? err.message : '网络连接失败，请稍后重试'

function pickFile(files: FileList, report: (error: string) => void) {
  if (files.length !== 1) {
    report('请一次选择一个文件')
    return
  }
  const file = files[0]
  const error = toolFileError(file.name, file.size)
  report(error)
  if (!error) return file
}

function ToolEditor({ draft, change, saving, cancel, save, report, standalone, progress, error }: {
  draft: ToolDraft
  change: (value: ToolDraft) => void
  saving: boolean
  cancel: () => void
  save: () => void
  report: (message: string) => void
  standalone: boolean
  progress: number
  error: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, drag] = useState(false)
  const { title, version, description, tool, file, url } = draft
  const link = draft.source === 'link'
  const linkError = link && url.trim() ? toolLinkError(url.trim()) : ''
  const filename = file?.name || tool?.filename

  function select(files: FileList | null) {
    if (!files?.length || saving || link) return
    const next = pickFile(files, report)
    if (!next) return
    const auto = !title.trim() || (!tool && file && title === fileTitle(file.name))
    change({ ...draft, title: auto ? fileTitle(next.name) : title, file: next })
  }

  return <div className="tool-editor" role="group" aria-label={tool ? '编辑工具' : '添加工具'}
    onDragOver={(e) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = saving || link ? 'none' : 'copy'
      drag(!saving && !link)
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
    {!standalone && <div className="tool-line">
      <IconButton icon={ArrowLeft} name="返回工具列表" onClick={cancel} disabled={saving} />
      <strong className="grow">{tool ? '编辑工具' : '添加工具'}</strong>
      <small>所有团队成员可见</small>
    </div>}
    <SelectionGroup aria-label="工具来源">
      <button type="button" disabled={saving} className={!link ? 'selected' : ''} aria-pressed={!link}
        onClick={() => change({ ...draft, source: 'file' })}><FileUp size={15} />上传文件</button>
      <button type="button" disabled={saving} className={link ? 'selected' : ''} aria-pressed={link}
        onClick={() => change({ ...draft, source: 'link' })}><Link2 size={15} />外部链接</button>
    </SelectionGroup>
    {link ? <label>工具链接
      <input type="url" autoComplete="off" spellCheck={false} aria-required="true" aria-invalid={!!linkError}
        value={url} placeholder="https://example.com/tools" maxLength={toolLimits.url}
        disabled={saving} onChange={e => change({ ...draft, url: e.target.value })} />
    </label> : <>
      <input type="file" hidden ref={input} aria-label="选择工具文件" disabled={saving}
        accept={toolTypes.map((ext) => '.' + ext).join(',')}
        onChange={(e) => { select(e.target.files); e.target.value = '' }} />
      <div className="tool-line">
        <button type="button" className="tool-source grow" disabled={saving} data-dragging={dragging}
          title={toolTypes.join('、').toUpperCase()} onClick={() => input.current?.click()}>
          {filename && !dragging ? <>
            <FileMark name={filename} />
            <span className="grow truncate" title={filename}>{filename}</span>
            <small>{bytes(file?.size ?? tool?.size ?? 0)}</small>
            <span>更换</span>
          </> : <>
            <FileUp size={standalone ? 25 : 18} />
            <span>{dragging ? '松开选择文件' : '选择或拖入工具文件'}</span>
            <small>ZIP、7Z、RAR、EXE、MSI、表格及文档 · ≤ 32 MB</small>
          </>}
        </button>
        {file && <IconButton name={tool?.filename ? '恢复原文件' : '移除文件'} icon={tool?.filename ? Undo2 : X} disabled={saving}
          onClick={() => change({ ...draft, file: undefined })} />}
      </div>
    </>}
    <div className="tool-fields">
      <label>工具名称
        <input type="text" autoComplete="off" aria-required="true" value={title} placeholder="例如：串口日志分析器"
          disabled={saving} maxLength={toolLimits.title} onChange={(e) => change({ ...draft, title: e.target.value })} />
      </label>
      <label>版本
        <input type="text" autoComplete="off" value={version} placeholder="选填，如 1.0"
          disabled={saving} maxLength={toolLimits.version} onChange={(e) => change({ ...draft, version: e.target.value })} />
      </label>
    </div>
    <label><span className="tool-line">工具说明<small aria-hidden>{description.length} / {toolLimits.description}</small></span>
      <textarea rows={standalone ? 3 : 2} value={description} placeholder="选填，可注明用途、适用系统和版本变化"
        disabled={saving} maxLength={toolLimits.description} onChange={(e) => change({ ...draft, description: e.target.value })} />
    </label>
    {saving && !link && file && <div className="tool-progress" role="status">
      <progress value={progress} max={100} aria-label="上传进度" />
      <span>{progress < 100 ? '正在上传 ' + progress + '%' : '正在发布…'}</span>
    </div>}
    {(error || linkError) && <div className="tool-error" role="alert">{error || linkError}</div>}
    <div className="tool-line tool-submit">
      <small className="grow">{tool?.filename && (link || file) ? '保存后将替换原文件' :
        tool?.url && !link ? '保存后将替换原链接' :
        standalone && <><UsersRound size={15} />所有团队成员可见</>}</small>
      <button type="button" className="btn" disabled={saving} onClick={cancel}>取消</button>
      <button type="button" className="btn primary"
        disabled={saving || !title.trim() || (link ? !url.trim() || !!linkError : !filename)} onClick={save}>
        {tool ? <Check size={15} /> : link ? <Link2 size={15} /> : <Upload size={15} />}
        {saving ? '正在保存…' : tool ? '保存修改' : link ? '发布链接' : '上传并发布'}
      </button>
    </div>
  </div>
}

export function TeamTools({ close, administrator, management = false }: {
  close?: () => void; administrator?: Member; management?: boolean
}) {
  const app = useApp()
  const user = administrator ?? app.user
  const admin = (management || !!administrator) && isAdmin(user)
  const [tools, setTools] = useState<Tool[]>()
  const [generation, refresh] = useState(0)
  const [query, search] = useState('')
  const [error, report] = useState('')
  const [draft, edit] = useState<ToolDraft>()
  const [removing, remove] = useState<Tool>()
  const [downloading, download] = useState('')
  const [progress, setProgress] = useState(0)
  const [published, setPublished] = useState('')
  const [busy, run] = useSubmission()
  const guard = { busy, modified: !!draft && (!!draft.file || draft.title !== (draft.tool?.title ?? '') ||
    draft.url !== (draft.tool?.url ?? '') || draft.version !== (draft.tool?.version ?? '') ||
    draft.description !== (draft.tool?.description ?? '')) }
  usePageGuard(close || draft || removing || busy ? guard : undefined)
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

  function start(tool?: Tool, files?: FileList) {
    report('')
    remove(undefined)
    const file = files && pickFile(files, report)
    edit({ tool, file, title: file ? fileTitle(file.name) : tool?.title ?? '',
      source: tool?.url ? 'link' : 'file', url: tool?.url ?? '',
      version: tool?.version ?? '', description: tool?.description ?? '' })
  }

  function act(action: () => Promise<void>) {
    if (busy) return
    report('')
    void run(async () => {
      try { await action() }
      catch (err) { report(failure(err)) }
      finally { download('') }
    })
  }

  const term = query.trim().toLowerCase()
  const visible = tools?.filter((item) => [item.title, item.url || item.filename, item.version, item.description, item.publisher]
    .some((text) => text.toLowerCase().includes(term)))
  const used = tools?.reduce((sum, item) => sum + item.size, 0) || 0
  const loading = !tools && !error
  function cancel() {
    if (canDiscard(guard)) { edit(undefined); remove(undefined); report('') }
  }
  function getFile(tool: Tool) {
    act(async () => {
      download(tool.id)
      await downloadTool(user.id, tool)
    })
  }
  function confirmRemove(tool: Tool) {
    act(async () => {
      await deleteTool(user.id, tool)
      setTools(tools?.filter((item) => item.id !== tool.id))
      remove(undefined)
      app?.toast('工具已删除')
    })
  }
  const editor = draft && admin && <ToolEditor draft={draft} change={value => { edit(value); report('') }}
    saving={busy} report={report} cancel={cancel} progress={progress} standalone={management}
    error={error} save={() => act(async () => {
      setProgress(0)
      if (draft.source === 'file' && draft.file && used - (draft.tool?.size ?? 0) + draft.file.size > toolLimits.total) {
        report('团队工具总容量不能超过 ' + bytes(toolLimits.total) + '，请先清理旧工具或刷新列表')
        return
      }
      const saved = await saveTool(user.id, draft, setProgress)
      setTools([saved, ...(tools ?? []).filter((item) => item.id !== saved.id)])
      edit(undefined)
      if (!draft.tool || draft.file || saved.url !== draft.tool.url) { search(''); setPublished(saved.id + ':' + saved.rev) }
      app?.toast(draft.tool ? '工具已更新' : '工具已发布')
    })} />
  if (!close) return <>
    <ToolCatalog key={published} management={admin} tools={tools} matches={visible} used={used} loading={loading} locked={busy}
      query={query} search={search} refresh={() => refresh(value => value + 1)} start={start}
      download={getFile} downloading={downloading} remove={tool => { report(''); remove(tool) }}
      error={!draft && !removing ? error : ''} />
    {editor && <Modal title={draft?.tool ? '编辑工具' : '添加工具'} close={cancel}>
      <div className="team-tools tool-publish">{editor}</div>
    </Modal>}
    {removing && <Modal title="删除工具" small close={cancel} footer={<>
      <button className="btn" disabled={busy} onClick={cancel}>取消</button>
      <button className="btn tool-delete" disabled={busy} onClick={() => confirmRemove(removing)}>
        <Trash2 size={15} />{busy ? '正在删除…' : '确认删除'}
      </button>
    </>}>
      <div className="tool-delete-summary">
        <FileMark name={removing.filename} />
        <div><strong>{removing.title}</strong><small>{removing.url || removing.filename + ' · ' + bytes(removing.size)}</small></div>
      </div>
      <p>此工具将从团队工具中移除，删除后无法恢复。</p>
      {error && <div role="alert" className="tool-error">{error}</div>}
    </Modal>}
  </>
  return <Modal title="工具管理" close={() => { if (canDiscard(guard)) close() }}>
    <div className="team-tools">
      {editor || <>
        <div className="tool-line">
          <PackageOpen size={17} aria-hidden="true" />
          <strong className="grow">团队工具{tools && ' · ' + tools.length}</strong>
          {admin && <button type="button" className="btn primary" disabled={busy || !tools || tools.length >= toolLimits.count}
            onClick={() => start()}><Plus size={15} />添加工具</button>}
        </div>
        <SearchForm className="compact" label="团队工具筛选" disabled={busy} loading={loading}
          refreshLabel="刷新工具列表" onRefresh={() => refresh(value => value + 1)}
          onReset={() => { search(''); remove(undefined) }}>
          <div className="tool-filter grow">
            <Search size={15} aria-hidden="true" />
            <input type="text" aria-label="搜索团队工具" placeholder="搜索工具名、文件名、链接或说明"
              value={query} disabled={busy} onChange={(e) => { search(e.target.value); remove(undefined) }} />
            {query && <IconButton icon={X} name="清空工具搜索" onClick={() => search('')} />}
          </div>
        </SearchForm>
        {loading ? <small role="status">正在读取团队工具…</small> : visible && !visible.length ?
          <div className="tool-empty">
            <PackageOpen size={30} aria-hidden="true" />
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
                {tool.url || tool.filename + ' · ' + bytes(tool.size)} · {relative(tool.updated)}
              </small>
            </div>
            <div className="tool-buttons">
              {admin && <>
                <IconButton name={'编辑 ' + tool.title} icon={Pencil} disabled={busy} onClick={() => start(tool)} />
                <IconButton name={'删除 ' + tool.title} icon={Trash2} disabled={busy}
                  onClick={() => { report(''); remove(tool) }} />
              </>}
            </div>
            {admin && removing?.id === tool.id && removing.rev === tool.rev && <div className="tool-wide tool-line tool-confirm">
              <span className="grow">删除「{tool.title}」后无法恢复。</span>
              <button type="button" className="btn" disabled={busy} onClick={() => remove(undefined)}>取消</button>
              <button type="button" className="btn" disabled={busy} onClick={() => confirmRemove(tool)}>确认删除</button>
            </div>}
          </li>)}
        </ul>}
        {admin && tools && <div className="tool-capacity">
          <meter min={0} max={toolLimits.total} value={used} aria-label="工具存储用量" />
          <small>{bytes(used)} / {bytes(toolLimits.total)}</small>
        </div>}
      </>}
      {!editor && error && <div role="alert" className="tool-error">{error}</div>}
    </div>
  </Modal>
}
