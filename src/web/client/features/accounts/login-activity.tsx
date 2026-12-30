import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleX, History, Inbox,
  ListFilter, LogOut, Monitor, MonitorSmartphone, RefreshCw, Smartphone, Tablet,
} from 'lucide-react'
import { useBrowse } from '../../core/journey'
import { relative, stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup, SelectionGroup } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { localDay } from '../today/tasks.mjs'
import { request } from './session'
import './login-activity.css'

const methods = { password: '密码登录', email: '邮箱验证码登录', register: '注册登录', renew: '改密后登录' }
const outcomes = { all: '全部结果', success: '登录成功', failed: '登录失败' }
const ranges = { 1: '最近 24 小时', 7: '最近 7 天', 30: '最近 30 天', 90: '最近 90 天' }
type Range = keyof typeof ranges | { start: string; end: string }
type Query = { history: boolean; range: Range; result: keyof typeof outcomes; page: number; anchor?: number }
type Client = { ip: string | null; device: { kind: string; browser: string; system: string } | null }
type Session = Client & { id: string; started: number | null; seen: number | null; current: boolean }
type RecordRow = Client & { id: number; time: number; result: 'success' | 'failed'; method: keyof typeof methods }
type Page = { rows: (Session | RecordRow)[]; total: number; page: number; pageSize: number; anchor?: number }
type Target = 'others' | 'all' | Session

function endpoint(actor: number, { page, history, result, range, anchor }: Query) {
  const params = new URLSearchParams({ actor: String(actor), page: String(page) })
  if (!history) return 'auth/devices?' + params
  if (result !== 'all') params.set('result', result)
  if (anchor) params.set('anchor', String(anchor))
  if (typeof range === 'number') params.set('days', String(range))
  else {
    params.set('since', String(Date.parse(range.start + 'T00:00:00')))
    params.set('until', String(Date.parse(range.end + 'T23:59:59.999')))
  }
  return 'auth/login-history?' + params
}

function CustomDates({ range, apply }: { range: Range; apply: (range: Range) => void }) {
  const today = localDay()
  const min = localDay(new Date(Date.now() - 90 * 86400000))
  const [start, setStart] = useState(typeof range === 'number'
    ? localDay(new Date(Date.now() - (range - 1) * 86400000)) : range.start)
  const [end, setEnd] = useState(typeof range === 'number' ? today : range.end)
  return <form className="login-dates" onSubmit={e => {
    e.preventDefault()
    apply({ start, end })
  }}>
    <label>开始日期<input required type="date" min={min} max={today} value={start}
      onChange={e => setStart(e.target.value)} /></label>
    <label>结束日期<input required type="date" min={start || min} max={today} value={end}
      onChange={e => setEnd(e.target.value)} /></label>
    <button className="btn primary">应用日期</button>
  </form>
}

function HistoryFilters({ query: { range, result }, change }: {
  query: Query; change: (filters: Partial<Query>) => void
}) {
  const label = typeof range === 'number' ? ranges[range] : '自定义日期'
  return <>
    <Popup name="登录时间范围" className="btn" wide={244} align="right"
      trigger={<><CalendarDays size={15} />{label}<ChevronDown size={14} /></>}>
      {close => <>
        {([1, 7, 30, 90] as const).map(days => <MenuItem key={days} selected={days === range}
          onClick={() => { change({ range: days }); close() }}>{ranges[days]}</MenuItem>)}
        <hr />
        <CustomDates range={range} apply={range => { change({ range }); close() }} />
      </>}
    </Popup>
    <Popup name="登录结果" className="btn" align="right" wide={142}
      trigger={<><ListFilter size={15} />{outcomes[result]}<ChevronDown size={14} /></>}>
      {close => (Object.keys(outcomes) as (keyof typeof outcomes)[]).map(key =>
        <MenuItem key={key} selected={result === key} onClick={() => { change({ result: key }); close() }}>
          {outcomes[key]}
        </MenuItem>)}
    </Popup>
  </>
}

function DeviceName({ client }: { client: Session | RecordRow }) {
  const { device } = client
  const Icon = device?.kind === 'tablet' ? Tablet : device?.kind === 'mobile' ? Smartphone : Monitor
  return <div className="login-device">
    <span data-kind={device?.kind}><Icon size={21} /></span>
    <div>
      <strong>{device?.system ?? '未知设备'}
        {'current' in client && client.current && <span className="login-badge">当前设备</span>}
      </strong>
      <small>{device?.browser ?? '未知浏览器'}</small>
    </div>
  </div>
}

function LoginTable({ page, history, select }: { page: Page; history: boolean; select: (target: Target) => void }) {
  return <table className="login-table" aria-label={history ? '登录记录' : '已登录设备'}>
    <thead><tr>
      <th>设备 / 浏览器</th><th>IP 地址</th>
      {history ? <><th>登录时间</th><th>登录方式</th><th>结果</th></> :
        <><th>最近活动</th><th>登录时间</th><th>操作</th></>}
    </tr></thead>
    <tbody>{page.rows.map(row => <tr key={row.id}>
      <td><DeviceName client={row} /></td>
      <td data-label="IP 地址"><span className="login-ip">{row.ip || '未知'}</span></td>
      {'current' in row ? <>
        <td data-label="最近活动">{row.seen ? <time dateTime={new Date(row.seen).toISOString()}>
          {relative(row.seen)}<small>{stamp(row.seen)}</small>
        </time> : '未知'}</td>
        <td data-label="登录时间">{row.started ? stamp(row.started) : '未知'}</td>
        <td><button className="link" onClick={() => select(row)}>退出登录</button></td>
      </> : <>
        <td data-label="登录时间">{stamp(row.time)}</td>
        <td data-label="登录方式">{methods[row.method]}</td>
        <td><span className="login-badge" data-result={row.result}>
          {row.result === 'success' ? <><CircleCheck size={14} />成功</> : <><CircleX size={14} />失败</>}
        </span></td>
      </>}
    </tr>)}</tbody>
  </table>
}

function ConfirmLogout({ target, close, done }: { target: Target; close: () => void; done: () => void }) {
  const { user, toast } = useApp()
  const [busy, pending] = useState(false)
  const [error, fail] = useState('')
  const title = target === 'all' ? '下线全部设备' : target === 'others' ? '下线其他设备' : '退出登录'
  async function submit() {
    pending(true)
    fail('')
    const action = typeof target === 'string' ? { scope: target } : { scope: 'one', id: target.id }
    try {
      const result = await request('auth/devices/revoke', { actor: user.id, ...action }, AbortSignal.timeout(15000))
      if (result.signedOut) return location.replace('/team')
      toast(result.count ? '已下线 ' + result.count + ' 台设备' : '没有其他已登录设备')
      done()
    } catch (e) {
      fail(e instanceof Error && !(e instanceof SyntaxError || e instanceof TypeError || e instanceof DOMException)
        ? e.message : '操作未确认，请刷新设备列表后重试')
      pending(false)
    }
  }
  return createPortal(<Modal title={title} small close={() => { if (!busy) close() }} footer={<>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn login-confirm" disabled={busy} onClick={submit}><LogOut size={15} />
      {busy ? '正在下线…' : '确认' + title}</button>
  </>}>
    <div className="login-prompt">
      {typeof target !== 'string' && <><DeviceName client={target} /><span>{target.ip}</span></>}
      <p>{target === 'all' ? '所有设备都将退出登录，包括当前设备。继续使用需要重新登录。' :
        target === 'others' ? '除当前设备外，其他设备都需要重新登录。当前设备不受影响。' :
        target.current ? '当前设备将退出登录，其他设备不受影响。' : '该设备将退出登录，再次访问时需要重新登录。'}</p>
      {error && <p role="alert">{error}</p>}
    </div>
  </Modal>, document.body)
}

export function LoginActivity({ shortcut }: { shortcut: string }) {
  const { user } = useApp()
  const [query, setQuery] = useBrowse<Query>('loginActivity', {
    history: shortcut === 'history' || shortcut === 'failed', range: 7,
    result: shortcut === 'failed' ? 'failed' : 'all', page: 1,
  })
  const [response, setResponse] = useState<{ query: Query; data?: Page }>()
  const [target, select] = useState<Target>()
  const { history, range } = query
  const loading = response?.query !== query
  const data = !loading ? response?.data : undefined
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0
  const change = (next: Partial<Query> = {}) => setQuery({ ...query, page: 1, anchor: undefined, ...next })
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    request(endpoint(user.id, query), undefined, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
      .then(data => { if (!signal.aborted) setResponse({ query, data }) })
      .catch(() => { if (!signal.aborted) setResponse({ query }) })
    return () => controller.abort()
  }, [user.id, query])

  return <section className="login-activity" aria-label="登录" aria-busy={loading}>
    <div className="login-tools">
      <div data-shortcut={shortcut}>
        <SelectionGroup aria-label="登录信息">
          <button aria-pressed={!history} className={!history ? 'selected' : ''} onClick={() => change({ history: false })}>
            <MonitorSmartphone size={16} />已登录设备</button>
          <button aria-pressed={history} className={history ? 'selected' : ''} onClick={() => change({ history: true })}>
            <History size={16} />登录记录</button>
        </SelectionGroup>
      </div>
      {history ? <SearchForm className="login-actions" label="登录记录筛选" loading={loading}
        resetLabel="重置筛选" refreshLabel="刷新登录记录" onReset={() => change({ range: 7, result: 'all' })}
        onRefresh={() => change()}>
        <HistoryFilters query={query} change={change} />
      </SearchForm> : <div className="login-actions">
        <button className="btn" disabled={!data || data.total < 2} onClick={() => select('others')}>
          <LogOut size={15} />下线其他设备</button>
        <button className="btn login-all" disabled={!data} onClick={() => select('all')}>下线全部设备</button>
        <IconButton name="刷新已登录设备" icon={RefreshCw} disabled={loading} onClick={() => change()} />
      </div>}
    </div>
    {history && typeof range !== 'number' && <p className="login-range">{range.start} 至 {range.end}</p>}
    {loading ? <div className="empty" role="status">正在加载…</div> :
      !data ? <div className="empty" role="alert">登录信息加载失败
        <button className="link" onClick={() => change()}>重新加载</button>
      </div> :
      !data.rows.length ? <div className="empty" role="status"><Inbox />{history ? '此时间范围内没有匹配的登录记录' : '暂无已登录设备'}</div> :
      <>
        <LoginTable page={data} history={history} select={select} />
        <div className="login-pages">
          <span>共 {data.total} {history ? '条记录' : '台已登录设备'}</span>
          {pages > 1 && <>
            <IconButton name="上一页" icon={ChevronLeft} disabled={data.page === 1}
              onClick={() => change({ page: data.page - 1, anchor: data.anchor })} />
            {data.page} / {pages}
            <IconButton name="下一页" icon={ChevronRight} disabled={data.page === pages}
              onClick={() => change({ page: data.page + 1, anchor: data.anchor })} />
          </>}
        </div>
      </>}
    {target && <ConfirmLogout target={target} close={() => select(undefined)}
      done={() => { select(undefined); change() }} />}
  </section>
}
