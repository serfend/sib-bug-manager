import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleX, ClipboardList, Copy,
  FileSearch, Info, RefreshCw, RotateCcw, Search, SquareTerminal, TriangleAlert,
} from 'lucide-react'
import { apiFetch } from '../../core/api'
import { systemLogs } from '../../core/navigation'
import { stamp } from '../../core/time'
import type { Workspace } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { MemberPicker } from '../../ui/member-picker'
import { Avatar } from '../../ui/people'
import './system-logs.css'

const tabs = [
  { id: 'business', title: '业务日志', icon: ClipboardList },
  { id: 'operations', title: '运维日志', icon: SquareTerminal },
] as const
const levels = {
  success: ['成功', CircleCheck], failed: ['失败', CircleX], info: ['INFO', Info],
  warn: ['WARN', TriangleAlert], error: ['ERROR', CircleAlert], debug: ['DEBUG', SquareTerminal],
} as const
const sources = {
  business: ['账号', '成员', '项目', '缺陷', '附件', '测试计划', '用例库', '测试基线', '视图', '消息',
    '个人设置', '团队工具', '系统邮箱', '系统更新', '工作区'],
  operations: ['服务', '数据库', 'HTTP', 'console.log', 'console.info', 'console.warn', 'console.error', 'console.debug'],
}
type Stream = typeof tabs[number]['id']
type Level = keyof typeof levels
type Entry = {
  id: number; stream: Stream; time: number; level: Level; source: string; message: string
  actor: number | null; name: string | null; target: string | null; request: string | null
  status: number | null; route: string | null; duration: number | null
}
type Result = { rows: Entry[]; total: number; pageSize: number; page: number; anchor: number }
const defaults = { q: '', source: '', actor: '', level: '', range: '', page: 1, anchor: 0 }
type Filters = typeof defaults
const clock = (time: number) => new Date(time).toTimeString().slice(0, 8)
const date = (time: number) => new Date(time).toLocaleDateString('sv-SE')
const failureReasons: Record<number, string> = {
  400: '提交内容未通过校验', 401: '身份验证失败或登录已失效', 403: '无权执行该操作',
  404: '记录不存在或不可访问', 409: '当前状态与请求不一致', 413: '上传内容超出大小限制',
  415: '不支持的文件或请求格式', 429: '请求过于频繁', 500: '服务内部错误', 503: '服务暂时不可用',
}

function useLogs(actor: number, stream: Stream, filters: Filters, auto: boolean) {
  const [revision, setRevision] = useState(0)
  const [response, setResponse] = useState<{ data: Result; stream: Stream; filters: Filters }>()
  const result = response?.stream === stream && response.filters === filters ? response.data : undefined
  const [updated, setUpdated] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, report] = useState('')
  const refresh = () => setRevision(n => n + 1)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const { range, ...values } = filters
    const query = new URLSearchParams({ stream })
    for (const [key, value] of Object.entries(values)) if (value) query.set(key, String(value))
    if (range) query.set('since', String(range === 'today' ? new Date().setHours(0, 0, 0, 0)
      : Date.now() - Number(range) * 86400000))
    setLoading(true)
    report('')
    async function load() {
      try {
        const response = await apiFetch('admin/logs?' + query, {
          headers: { 'X-Sib-Actor': String(actor) },
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        })
        if ([401, 403, 409].includes(response.status)) {
          if (!signal.aborted) report('登录状态或权限已变化，请刷新页面')
          return
        }
        if (!response.ok) throw Error()
        const data: Result = await response.json()
        if (!signal.aborted) { setResponse({ data, stream, filters }); setUpdated(Date.now()) }
      } catch {
        if (!signal.aborted) report('日志加载失败，请稍后重试')
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    const timer = window.setTimeout(load, filters.q ? 250 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [actor, stream, filters, revision])
  useEffect(() => {
    if (!auto || loading || error) return
    const timer = window.setInterval(() => { if (!document.hidden) refresh() }, 10000)
    return () => clearInterval(timer)
  }, [auto, loading, error])
  return { result, loading, updated, error, refresh }
}

function Badge({ level }: { level: Level }) {
  const [label, Icon] = levels[level]
  return <span className="log-badge" data-level={level}><Icon size={14} />{label}</span>
}

function LogDetails({ row, target, close, trace }: {
  row: Entry; target: string; close: () => void; trace: (id: string) => void
}) {
  const [copied, setCopied] = useState('')
  const business = row.stream === 'business'
  const request = row.request
  const related = business ? row.level === 'failed' || row.route?.includes('/admin/') || (row.duration ?? 0) >= 2000
    : row.source === 'HTTP' && row.target
  async function copy() {
    try {
      await navigator.clipboard.writeText([stamp(row.time), levels[row.level][0], row.name, row.source, row.message,
        target, row.route, row.status, request].filter(Boolean).join(' · '))
      setCopied('已复制')
    } catch { setCopied('无法访问剪贴板，请手动选择文本') }
  }
  return <Modal drawer title={business ? '业务日志详情' : '运维日志详情'} close={close} footer={<>
    <span className="grow" role="status">{copied}</span>
    <button className="btn" onClick={copy}><Copy size={15} />复制日志</button>
  </>}>
    <div className="log-details">
      <div><Badge level={row.level} /><small>日志 #{row.id}</small></div>
      {business ? <h2>{row.message}</h2> : <pre>{row.message}</pre>}
      <dl>
        <dt>记录时间</dt><dd>{stamp(row.time)}.{String(row.time % 1000).padStart(3, '0')}</dd>
        {business && <><dt>操作人</dt><dd>{row.actor ? (row.name || '成员') + ' #' + row.actor : '未验证身份'}</dd></>}
        <dt>{business ? '业务模块' : '日志来源'}</dt><dd>{row.source}</dd>
        {target && <><dt>{business ? '操作对象' : '关联操作'}</dt><dd>{target}</dd></>}
        {row.status && failureReasons[row.status] && <><dt>失败分类</dt><dd>{failureReasons[row.status]}</dd></>}
        {row.route && <><dt>请求接口</dt><dd><code>{row.route}</code></dd></>}
        {row.status && <><dt>响应状态</dt><dd>HTTP {row.status} · {row.duration} ms</dd></>}
        {request && <><dt>请求编号</dt><dd><code>{request}</code></dd></>}
      </dl>
      {related && request && <button className="link" onClick={() => trace(request)}>
        查看关联{business ? '运维' : '业务'}日志<ArrowRight size={15} />
      </button>}
    </div>
  </Modal>
}

export default function LogPage({ data, embedded }: { data: Workspace; embedded?: boolean }) {
  const [stream, setStream] = useState<Stream>('business')
  const [filters, setFilters] = useState({ business: defaults, operations: defaults })
  const [selected, select] = useState<Entry>()
  const [live, setLive] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const business = stream === 'business'
  const current = filters[stream]
  const { q, level, source, actor, range } = current
  const filtered = !!(q || level || source || actor || range)
  const { result, loading, updated, error, refresh } = useLogs(data.actor, stream, current, live && !selected)
  const pages = result ? Math.ceil(result.total / result.pageSize) : 0
  const options: Level[] = business ? ['success', 'failed'] : ['info', 'warn', 'error', 'debug']
  useEffect(() => { if (body.current) body.current.scrollTop = 0 }, [stream, current])
  function filter(change: Partial<Filters>) {
    setFilters({ ...filters, [stream]: { ...current, page: 1, anchor: 0, ...change } })
  }
  function page(n: number) {
    setLive(false)
    filter({ page: n, anchor: result?.anchor ?? 0 })
  }
  function trace(id: string) {
    const next = business ? 'operations' : 'business'
    select(undefined)
    setFilters({ ...filters, [next]: { ...defaults, q: id } })
    setStream(next)
  }
  function target(row: Entry) {
    return (row.target || '').replace(/(项目|成员) #(\d+)/g, (label, kind, id) => {
      const items = kind === '项目' ? data.projects : data.members
      return items.find(item => item.id === Number(id))?.name || label
    })
  }
  return <div className="system-logs" data-stream={stream}>
    <div className="heading">
      {!embedded && <h1>{systemLogs}</h1>}
      <span className="grow" />
      {updated > 0 && !error && <small>{clock(updated)} 更新</small>}
      <label className="log-live" title="每 10 秒刷新一次">
        <input type="checkbox" role="switch" checked={live} onChange={e => {
          if (e.target.checked) filter({})
          setLive(e.target.checked)
        }} />自动刷新
      </label>
      <IconButton name="刷新日志" icon={RefreshCw} disabled={loading}
        onClick={() => current.anchor ? filter({}) : refresh()} />
    </div>
    <SelectionGroup className="tabs log-tabs" role="tablist" aria-label={systemLogs}>
      {tabs.map(({ id, title, icon: Icon }) => <button key={id} id={'log-' + id} role="tab"
        aria-selected={stream === id} aria-controls="logs-panel" tabIndex={stream === id ? 0 : -1}
        className={stream === id ? 'active' : ''} onClick={() => {
          if (filters[id].anchor) setLive(false)
          setStream(id)
        }}>
        <Icon size={17} />{title}
      </button>)}
    </SelectionGroup>
    <div role="tabpanel" id="logs-panel" aria-labelledby={'log-' + stream}>
      <div className="log-filters">
        <label><Search size={16} /><input type="search" aria-label="搜索日志" maxLength={100}
          placeholder={business ? '搜索操作、姓名、对象或请求编号' : '搜索日志内容、来源或请求编号'}
          value={q} onChange={e => filter({ q: e.target.value })} /></label>
        <select aria-label="时间范围" value={range} onChange={e => filter({ range: e.target.value })}>
          <option value="">全部时间</option><option value="today">今天</option><option value="1">近 24 小时</option>
          <option value="7">近 7 天</option><option value="30">近 30 天</option>
        </select>
        {business && <MemberPicker name="操作人" compact value={actor ? +actor : -1}
          options={[{ id: -1, name: '全部操作人' }, ...data.members]}
          onChange={(id) => filter({ actor: id === -1 ? '' : String(id) })} />}
        <select aria-label={business ? '业务模块' : '日志来源'} value={source} onChange={e => filter({ source: e.target.value })}>
          <option value="">{business ? '全部模块' : '全部来源'}</option>
          {sources[stream].map(item => <option key={item}>{item}</option>)}
        </select>
        <select aria-label={business ? '操作结果' : '日志级别'} value={level} onChange={e => filter({ level: e.target.value })}>
          <option value="">{business ? '全部结果' : '全部级别'}</option>
          {options.map(item => <option key={item} value={item}>{levels[item][0]}</option>)}
        </select>
        <IconButton icon={RotateCcw} name="清空筛选" disabled={!filtered} onClick={() => filter(defaults)} />
      </div>
      <div className="log-body" ref={body} aria-busy={loading}>
        <div className="log-grid log-head" aria-hidden>
          <span>记录时间</span>
          {business ? <><span>操作人</span><span>业务模块</span><span>操作</span><span>操作对象</span><span>结果</span></> :
            <><span>级别</span><span>来源</span><span>日志内容</span></>}
        </div>
        {error ? <div role="alert" className="empty"><CircleAlert />{error}
          <button className="link" onClick={refresh}>重新加载</button></div> :
          !result || !result.rows.length ? <div className="empty" role="status"><FileSearch />
            {loading ? '正在加载…' : filtered ? '没有符合条件的日志' : '暂无日志'}
            {!loading && filtered && <button className="link" onClick={() => filter(defaults)}>清空筛选</button>}
          </div> : result.rows.map(row => <button type="button" key={row.id} className="log-grid log-row"
            onClick={() => select(row)} aria-haspopup="dialog">
            <time dateTime={new Date(row.time).toISOString()}><span>{date(row.time)}</span> {clock(row.time)}</time>
            {business ? <>
              <span className="person"><Avatar member={data.members.find(m => m.id === row.actor)} size={25} />
                <span className="truncate">{row.name || '未验证身份'}</span></span>
              <span className="log-source truncate">{row.source}</span>
              <strong className="log-message truncate">{row.message}</strong>
              <span className="log-target truncate">{target(row) || '–'}</span>
              <Badge level={row.level} />
            </> : <>
              <Badge level={row.level} />
              <span className="log-source truncate">{row.source}</span>
              <code className="log-message truncate">{row.message}</code>
            </>}
            <ChevronRight size={16} />
          </button>)}
      </div>
      {result && !error && <div className="log-pages">
        <span className="grow" aria-live="polite">共 {result.total.toLocaleString()} 条日志</span>
        {pages > 1 && <>
          <IconButton name="上一页" icon={ChevronLeft} disabled={loading || result.page <= 1} onClick={() => page(result.page - 1)} />
          <span>{result.page} / {pages}</span>
          <IconButton name="下一页" icon={ChevronRight} disabled={loading || result.page >= pages} onClick={() => page(result.page + 1)} />
        </>}
      </div>}
    </div>
    {selected && <LogDetails row={selected} target={target(selected)} close={() => select(undefined)} trace={trace} />}
  </div>
}
