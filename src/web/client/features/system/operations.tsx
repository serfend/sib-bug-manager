import { useRef, useState, type ReactNode } from 'react'
import {
  Activity, ArrowDown, ArrowUp, ArrowUpDown, ChartSpline, ChevronDown, ChevronLeft, ChevronRight,
  CircleAlert, Clock3, Cpu, Download, HardDrive, MemoryStick, Pause, Pin, PinOff, Play,
  Server, TableProperties, TriangleAlert, type LucideIcon,
} from 'lucide-react'
import { operationsManagement } from '../../core/navigation'
import { stamp } from '../../core/time'
import { IconButton, SelectionGroup } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { clock, format, size, uptime, useMonitor, type Snapshot } from './monitor'
import { ResourceChart, ResourceStats } from './resource-chart'
import { charts, exportMetrics, intervalLabel, pointTime, type Chart } from './resource-metrics'
import './operations.css'

const ranges = [
  [5, '5 分钟'], [15, '15 分钟'], [60, '1 小时'], [360, '6 小时'], [1440, '24 小时'],
  [10080, '7 天'], [21600, '15 天'], [129600, '90 天'],
] as const
const tabs = [['trends', '资源趋势', ChartSpline], ['stats', '指标明细', TableProperties]] as const

function Meter({ name, icon: Icon, value, children, received, waiting }: {
  name: string; icon: LucideIcon; value: number | null; children: ReactNode; received?: number | null; waiting?: boolean
}) {
  const rate = received !== undefined
  const [number, unit] = value === null ? [waiting ? '采集中' : '不可用', '']
    : rate ? size(value, true) : [value.toFixed(1), '%']
  const high = !rate && value !== null && value >= 90
  const percent = rate ? (value ? 100 * (received ?? 0) / value : 0) : value ?? 0
  return <section className="ops-meter" aria-label={name} data-high={high}>
    <h3>{name}
      {high && <span title="使用率已达到 90%"><TriangleAlert size={13} />偏高</span>}
    </h3>
    <div className="ops-value" data-empty={!unit}>{number}<span>{unit}</span></div>
    <div className="ops-gauge" aria-hidden="true" title={rate && value ? '接收占比 ' + percent.toFixed(1) + '%' : undefined}>
      <svg viewBox="0 0 64 64" fill="none">
        <circle cx="32" cy="32" r="28" stroke={rate && value ? 'var(--op-send)' : 'var(--op-track)'} />
        {percent > 0 && <circle cx="32" cy="32" r="28" pathLength={100} stroke="currentColor"
          strokeDasharray={percent + ' 100'} strokeLinecap={rate ? 'butt' : 'round'} />}
      </svg>
      <Icon size={23} />
    </div>
    <div className="ops-detail">{children}</div>
  </section>
}

function Overview({ data }: { data: Snapshot }) {
  const { host, latest, count } = data
  const { values, memoryTotal, available, diskFree, diskTotal, loads } = latest
  const { cpu, service, memory, disk, receive, send } = values
  const network = receive === null || send === null ? null : receive + send
  return <>
    <div className="ops-host">
      <span><Server size={15} />服务主机<strong>{host.platform} · {host.arch}</strong></span>
      <span><Clock3 size={15} />主机运行<strong>{uptime(latest.uptime)}</strong></span>
      <span><Activity size={15} />服务运行<strong>{uptime(latest.serviceUptime)}</strong></span>
      <span><MemoryStick size={16} />服务常驻内存<strong>{size(latest.rss).join(' ')}</strong></span>
    </div>
    <div className="ops-overview">
      <Meter name="CPU 使用率" icon={Cpu} value={cpu} waiting={count === 1}>
        <span>{loads.length} 逻辑核</span><span>服务进程 {format(service, false)}</span>
      </Meter>
      <Meter name="内存使用率" icon={MemoryStick} value={memory}>
        <span>可用 {size(available).join(' ')} / {size(memoryTotal).join(' ')}</span>
      </Meter>
      <Meter name={'硬盘使用率' + (host.volume ? ' ' + host.volume : '')} icon={HardDrive} value={disk}>
        {diskTotal && diskFree !== null ?
          <span>可用 {size(diskFree).join(' ')} / {size(diskTotal).join(' ')}</span> : '工作盘不可用'}
      </Meter>
      <Meter name="网络吞吐" icon={ArrowUpDown} value={network} received={receive} waiting={count < 3}>
        <span title="接收"><ArrowDown size={14} aria-label="接收" />{format(receive, true)}</span>
        <span title="发送"><ArrowUp size={14} aria-label="发送" />{format(send, true)}</span>
      </Meter>
    </div>
  </>
}

function Details({ latest }: { latest: Snapshot['latest'] }) {
  const max = Math.max(-1, ...latest.loads.filter(load => load !== null))
  return <details className="ops-cores">
    <summary><Cpu size={17} /><strong>逻辑核心</strong><span>{latest.model}</span>
      {max >= 0 && <span>最高负载 <strong>CPU {latest.loads.indexOf(max)} · {format(max, false)}</strong></span>}
      <ChevronDown size={16} />
    </summary>
    <div>{latest.loads.map((load, i) => <div key={i} data-high={load !== null && load >= 90}>
      <span>CPU {i}</span><strong>{format(load, false)}</strong>
      <div className="ops-bar"><i style={{ width: (load ?? 0) + '%' }} /></div>
    </div>)}</div>
  </details>
}

export default function Monitor({ actor, embedded }: { actor: number; embedded?: boolean }) {
  const [view, setView] = useState<'trends' | 'stats'>('trends')
  const [minutes, range] = useState(5)
  const [peak, mode] = useState(false)
  const [paused, pause] = useState(false)
  const [cursor, hover] = useState<number>()
  const [pinned, pin] = useState<number>()
  const [expanded, expand] = useState<Chart>()
  const panel = useRef<HTMLDivElement>(null)
  const details = view === 'stats'
  const locked = pinned !== undefined
  const { data, loading, error, refresh, switching } = useMonitor(actor, minutes, paused || locked)
  function select(index?: number) {
    hover(undefined)
    pin(index)
  }
  function reload() {
    select()
    refresh()
  }
  function inspect(time: number, chart: Chart) {
    if (!data) return
    const index = data.points.findIndex(point => point.time >= time)
    if (index < 0) return
    if (data.step > 5000) mode(true)
    setView('trends')
    expand(chart)
    select(index)
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('.ops-plot')?.focus())
  }
  const status = error ? '刷新失败' : !data ? '加载中' : locked ? '已定位' : paused ? '已暂停' : '实时监测'
  const exporting = details ? '指标明细' : '资源趋势'
  return <div className="operations">
    <div className="heading">
      {!embedded && <h1>{operationsManagement}</h1>}
      <span className="ops-status" role="status" data-state={error ? 'error' : !data ? 'loading' : paused || locked ? 'hold' : 'live'}
        title="主机每 5 秒采样一次">{status}</span>
      <div className="grow" />
      {data && <small>最新采样 <time title={stamp(data.latest.time)}>{clock(data.latest.time)}</time></small>}
      <div className="ops-actions">
        <IconButton name={locked || paused ? '继续刷新' : '暂停刷新'} icon={locked || paused ? Play : Pause}
          disabled={!data}
          onClick={() => {
            if (locked || paused) { pause(false); reload() }
            else pause(true)
          }} />
        <button className="btn export" aria-label={'导出' + exporting} title={'导出' + exporting + ' CSV'}
          disabled={!data || switching} onClick={() => data && exportMetrics(data, minutes, details, peak)}>
          <Download size={16} /><span>导出数据</span>
        </button>
      </div>
    </div>
    {error && <div className="ops-error" role="alert">
      <CircleAlert size={16} />{error}{data && '，当前显示上次采样'}
      <button className="link" disabled={loading} onClick={reload}>重新加载</button>
    </div>}
    {!data && loading && <div className="empty" role="status">正在加载主机指标…</div>}
    {data && <>
      <Overview data={data} />
      <SearchForm className="ops-tools compact" label="监测时段筛选" onReset={() => { range(5); mode(false); select() }}
        refreshLabel="刷新指标" onRefresh={reload} loading={loading}>
        <SelectionGroup className="tabs ops-tabs" role="tablist" aria-label="资源监测">
          {tabs.map(([id, name, Icon]) => <button key={id} id={'ops-' + id} role="tab" aria-controls="ops-panel"
            aria-selected={id === view} tabIndex={id === view ? 0 : -1} className={id === view ? 'active' : ''}
            onClick={() => { if (id !== view) { setView(id); select(); expand(undefined) } }}>
            <Icon size={17} />{name}
          </button>)}
        </SelectionGroup>
        {locked && data.points[pinned] ? <div className="ops-pin">
          <Pin size={15} />
          <time title={stamp(data.points[pinned].time)}>{pointTime(data.points[pinned], data.step)}</time>
          <IconButton name="上一个采样点" icon={ChevronLeft} disabled={pinned === 0} onClick={() => select(pinned - 1)} />
          <IconButton name="下一个采样点" icon={ChevronRight} disabled={pinned === data.points.length - 1}
            onClick={() => select(pinned + 1)} />
          <button className="link" onClick={() => select()} aria-label="取消定位" title="取消定位">
            <PinOff size={15} /><span>取消定位</span>
          </button>
        </div> : <small title={stamp(data.points[0].from ?? data.points[0].time) + ' 至 ' + stamp(data.latest.time)}>
          {switching ? loading ? '正在加载…' : '加载失败' : <>
          {data.count.toLocaleString()} 次采样 · {intervalLabel(data.step)}
          {data.step === 5000 ? '间隔' : '分段'}
        </>}</small>}
        <div className="grow" />
        {!details && minutes >= 60 && <select className="select" aria-label="统计口径" value={peak ? 'peak' : 'avg'}
          onChange={e => mode(e.target.value === 'peak')}>
          <option value="avg">均值</option><option value="peak">峰值</option>
        </select>}
        <SelectionGroup aria-label="监测时间范围">
          {ranges.map(([value, name]) => <button key={value} className={minutes === value ? 'selected' : ''}
            aria-pressed={minutes === value} onClick={() => { range(value); select() }}>{name}</button>)}
        </SelectionGroup>
      </SearchForm>
      <div role="tabpanel" id="ops-panel" aria-labelledby={'ops-' + view} ref={panel} aria-busy={switching && loading}>
        {switching ? <div className="empty">{loading ? '正在加载时段数据…' : '时段数据不可用'}</div> :
          details ? <ResourceStats data={data} inspect={inspect} /> : <div className="ops-charts">
            {(expanded ? [expanded] : charts).map(chart =>
              <ResourceChart key={chart.title} chart={chart} data={data} peak={peak}
                expanded={!!expanded} expand={() => expand(expanded ? undefined : chart)}
                inspect={time => inspect(time, chart)} cursor={pinned ?? cursor} hover={hover} pinned={locked} pin={select} />)}
          </div>}
      </div>
      <Details latest={data.latest} />
    </>}
  </div>
}
