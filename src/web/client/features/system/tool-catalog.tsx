import { useState } from 'react'
import {
  ArrowDownWideNarrow, ChevronDown, CircleAlert, Download, FileSearch, HardDrive,
  LoaderCircle, PackageOpen, Pencil, RefreshCw, Search, Trash2, Upload, UsersRound, X,
} from 'lucide-react'
import { toolLimits } from '../../../../shared/team-tools.mjs'
import { toolManagement } from '../../core/navigation'
import { stamp } from '../../core/time'
import { IconButton, MenuItem, Modal, Popup, SelectionGroup } from '../../ui/controls'
import type { Tool } from '../issues/team-tools-api'
import { bytes, fileKind, FileMark, toolKinds } from '../issues/tool-file'
import './tool-catalog.css'

const categories = { all: ['全部工具', PackageOpen], ...toolKinds } as const
const order = {
  最近更新: (a: Tool, b: Tool) => b.updated - a.updated,
  最早更新: (a: Tool, b: Tool) => a.updated - b.updated,
  名称升序: (a: Tool, b: Tool) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true }),
  文件从大到小: (a: Tool, b: Tool) => b.size - a.size,
  文件从小到大: (a: Tool, b: Tool) => a.size - b.size,
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

export function ToolCatalog({ tools, matches, used, loading, locked, query, search, refresh, start,
  download, downloading, remove, error }: {
  tools?: Tool[]; matches?: Tool[]; used: number; loading: boolean; locked: boolean
  query: string; search: (text: string) => void; refresh: () => void; start: (tool?: Tool, files?: FileList) => void
  download: (tool: Tool) => void; downloading: string; remove: (tool: Tool) => void; error: string
}) {
  const [category, select] = useState<keyof typeof categories>('all')
  const [sort, sortBy] = useState<keyof typeof order>('最近更新')
  const [detail, show] = useState<Tool>()
  const [dragging, drag] = useState(false)
  const filtered = category !== 'all' || !!query.trim()
  const rows = matches?.filter(t => category === 'all' || fileKind(t.filename) === category).sort(order[sort])
  const full = (tools?.length ?? 0) >= toolLimits.count || used >= toolLimits.total
  const canUpload = !locked && !!tools && !full && !detail
  return <section className="tool-catalog" onDragOver={e => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = canUpload ? 'copy' : 'none'
    drag(canUpload)
  }} onDragLeave={e => {
    if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) drag(false)
  }} onDrop={e => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    drag(false)
    if (canUpload) start(undefined, e.dataTransfer.files)
  }}>
    {dragging && <div className="catalog-drop"><Upload size={28} />松开选择工具文件</div>}
    <div className="heading">
      <h1>{toolManagement}</h1>
      <small><UsersRound size={15} />所有团队成员可下载</small>
      <span className="grow" />
      <button className="btn primary" disabled={!canUpload} onClick={() => start()}>
        <Upload size={16} />上传工具
      </button>
    </div>
    <SelectionGroup className="tabs tool-tabs" role="tablist" aria-label="工具类型">
      {(Object.keys(categories) as (keyof typeof categories)[]).map(key => {
        const [label, Icon] = categories[key]
        const count = key === 'all' ? tools?.length : tools?.filter(t => fileKind(t.filename) === key).length
        return <button key={key} role="tab" aria-selected={category === key} id={'tool-tab-' + key}
          aria-controls="tool-panel" className={category === key ? 'active' : ''} tabIndex={category === key ? 0 : -1}
          onClick={() => select(key)}>
          <Icon size={16} />{label}<span aria-hidden>{count ?? '-'}</span>
        </button>
      })}
    </SelectionGroup>
    <div role="tabpanel" id="tool-panel" aria-labelledby={'tool-tab-' + category}>
      <div className="tool-toolbar">
        <div className="tool-filter">
          <Search size={16} />
          <input type="text" aria-label="搜索团队工具" value={query} maxLength={180}
            placeholder="搜索工具、文件名或发布人" onChange={e => search(e.target.value)} />
          {query && <IconButton icon={X} name="清空工具搜索" onClick={() => search('')} />}
        </div>
        <Popup name="工具排序" className="btn tool-order" wide={168} align="right"
          trigger={<><ArrowDownWideNarrow size={16} /><span>{sort}</span><ChevronDown size={14} /></>}>
          {close => (Object.keys(order) as (keyof typeof order)[]).map(name =>
            <MenuItem key={name} selected={name === sort} onClick={() => { sortBy(name); close() }}>{name}</MenuItem>)}
        </Popup>
        <IconButton icon={RefreshCw} name="刷新工具列表" disabled={locked || loading} onClick={refresh} />
        {tools && <div className="tool-storage">
          <HardDrive size={16} />已用
          <span><b>{bytes(used)}</b> / {bytes(toolLimits.total)}</span>
          <meter min={0} max={toolLimits.total} high={toolLimits.total * .9} optimum={0}
            value={used} aria-label="工具存储用量" />
        </div>}
      </div>
      {full && <div className="tool-error" role="status">已达到工具数量或存储上限，删除不再使用的工具后可继续上传。</div>}
      {error && <div className="tool-error" role="alert"><CircleAlert size={16} />{error}
        <button className="link" onClick={refresh}>重新加载</button>
      </div>}
      {loading ? <div className="empty" role="status">正在读取团队工具…</div> : rows && !rows.length ?
        <div className="empty tool-blank" role="status">
          {filtered ? <FileSearch /> : <PackageOpen />}
          <strong>{filtered ? '未找到匹配的工具' : '暂无团队工具'}</strong>
          {filtered ? <button className="link" onClick={() => { select('all'); search('') }}>清空筛选</button> :
            <small>单个文件不超过 {bytes(toolLimits.file)}，最多 {toolLimits.count} 个工具</small>}
        </div> : !!rows?.length && <div className="tool-scroll" key={category + ':' + query + ':' + sort}>
          <table aria-label="团队工具列表">
            <thead><tr>
              <th>工具名称</th><th>版本</th><th>工具说明</th><th>文件大小</th><th>发布人</th><th>更新时间</th><th>操作</th>
            </tr></thead>
            <tbody>{rows.map(tool => <tr key={tool.id}>
              <td className="tool-identity">
                <button onClick={() => show(tool)} aria-label={'查看 ' + tool.title} title={tool.title}>
                  <FileMark name={tool.filename} />
                  <span className="grow">
                    <strong className="truncate">{tool.title}</strong>
                    <small className="truncate" title={tool.filename}>{tool.filename}</small>
                  </span>
                </button>
              </td>
              <td className="tool-version">{tool.version ? <span className="truncate" title={tool.version}>
                {tool.version}</span> : '-'}</td>
              <td className="tool-notes" title={tool.description}><span>{tool.description || '-'}</span></td>
              <td className="tool-size">{bytes(tool.size)}</td>
              <td className="tool-publisher truncate" title={tool.publisher}>{tool.publisher}</td>
              <td className="tool-time" title={stamp(tool.updated)}>{dateFormat.format(tool.updated)}</td>
              <td className="tool-buttons">
                <IconButton icon={tool.id === downloading ? LoaderCircle : Download}
                  name={(tool.id === downloading ? '正在下载 ' : '下载 ') + tool.title} disabled={locked}
                  onClick={() => download(tool)} />
                <IconButton icon={Pencil} name={'编辑 ' + tool.title} disabled={locked} onClick={() => start(tool)} />
                <IconButton icon={Trash2} name={'删除 ' + tool.title} disabled={locked} onClick={() => remove(tool)} />
              </td>
            </tr>)}</tbody>
          </table>
        </div>}
      {!!rows?.length && <small className="tool-count" role="status">
        {filtered ? '筛选结果 ' + rows.length + ' / ' + tools?.length + ' 个工具' : '共 ' + rows.length + ' 个工具'}
      </small>}
    </div>
    {detail && <Modal title="工具详情" close={() => show(undefined)} footer={<>
      <button className="btn" disabled={locked} onClick={() => { show(undefined); start(detail) }}>
        <Pencil size={15} />编辑工具
      </button>
      <button className="btn primary" disabled={locked} onClick={() => { show(undefined); download(detail) }}>
        <Download size={15} />下载工具
      </button>
    </>}>
      <div className="tool-details">
        <div className="tool-line"><FileMark name={detail.filename} /><strong>{detail.title}</strong></div>
        <dl>
          <dt>版本</dt><dd>{detail.version || '未填写'}</dd>
          <dt>文件</dt><dd>{detail.filename} · {bytes(detail.size)}</dd>
          <dt>发布人</dt><dd>{detail.publisher}</dd>
          <dt>更新时间</dt><dd>{stamp(detail.updated)}</dd>
          <dt>工具说明</dt><dd>{detail.description || '暂无说明'}</dd>
        </dl>
      </div>
    </Modal>}
  </section>
}
