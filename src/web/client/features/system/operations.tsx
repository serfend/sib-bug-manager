import { useState, type ReactNode } from 'react'
import {
  ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, CircleAlert, Cpu, HardDrive, MemoryStick, Pause, PinOff,
  Play, RefreshCw, Server, TriangleAlert, type LucideIcon,
} from 'lucide-react'
import { operationsManagement } from '../../core/navigation'
import { IconButton, SelectionGroup } from '../../ui/controls'
import { clock, format, size, uptime, useMonitor, type Snapshot } from './monitor'
import { charts, ResourceChart } from './resource-chart'
import './operations.css'

const ranges = [[5, '5 分钟'], [15, '15 分钟'], [60, '1 小时'], [360, '6 小时'], [1440, '24 小时']] as const

function Meter({ name, icon: Icon, value, children, rate = false, waiting }: {
  name: string; icon: LucideIcon; value: number | null; children: ReactNode; rate?: boolean; waiting?: boolean
}) {
  const [number, unit] = value === null ? [waiting ? '采集中' : '不可用', '']
    : rate ? size(value, true) : [value.toFixed(1), '%']
  const high = !rate && value !== null && value >= 90
  return <section className="ops-meter" aria-label={name}>
    <h3><i><Icon size={17} /></i>{name}
      {high && <span title="使用率已达到 90%"><TriangleAlert size={13} />偏高</span>}
    </h3>
    <div className="ops-value" data-empty={!unit}>{number}<span>{unit}</span></div>
    <div className="ops-detail">{children}</div>
    {!rate && <div className="ops-bar"><i style={{ width: (value ?? 0) + '%' }} /></div>}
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
      <span>主机运行 {uptime(latest.uptime)}</span>
      <span>服务运行 {uptime(latest.serviceUptime)}</span>
    </div>
    <div className="ops-overview">
      <Meter name="CPU 使用率" icon={Cpu} value={cpu} waiting={count === 1}>
        <span>{loads.length} 逻辑核</span><span>服务 {format(service, false)}</span>
      </Meter>
      <Meter name="内存使用率" icon={MemoryStick} value={memory}>
        <span>{size(memoryTotal - available).join(' ')} / {size(memoryTotal).join(' ')}</span>
      </Meter>
      <Meter name={'硬盘使用率' + (host.volume ? ' ' + host.volume : '')} icon={HardDrive} value={disk}>
        {diskTotal && diskFree !== null ?
          <span>可用 {size(diskFree).join(' ')} / {size(diskTotal).join(' ')}</span> : '工作盘不可用'}
      </Meter>
      <Meter name="网络吞吐" icon={ArrowUpDown} value={network} rate waiting={count < 3}>
        <span title="接收"><ArrowDown size={14} />{format(receive, true)}</span>
        <span title="发送"><ArrowUp size={14} />{format(send, true)}</span>
      </Meter>
    </div>
  </>
}

function Details({ latest }: { latest: Snapshot['latest'] }) {
  return <details className="ops-cores">
    <summary><ChevronDown size={16} /><strong>逻辑核心</strong><span>{latest.model}</span>
      <span>服务常驻内存 {size(latest.rss).join(' ')}</span>
    </summary>
    <div>{latest.loads.map((load, i) => <div key={i}>
      <span>CPU {i}</span><strong>{format(load, false)}</strong>
      <div className="ops-bar"><i style={{ width: (load ?? 0) + '%' }} /></div>
    </div>)}</div>
  </details>
}

export default function Monitor({ actor, embedded }: { actor: number; embedded?: boolean }) {
  const [minutes, range] = useState(5)
  const [peak, mode] = useState(false)
  const [paused, pause] = useState(false)
  const [cursor, hover] = useState<number>()
  const [pinned, pin] = useState<number>()
  const [expanded, expand] = useState<string>()
  const locked = pinned !== undefined
  const { data, loading, error, refresh, switching } = useMonitor(actor, minutes, paused || locked)
  function resetCursor() {
    hover(undefined)
    pin(undefined)
  }
  const status = error ? '刷新失败' : locked ? '已定位' : paused ? '已暂停' : !data ? '加载中' : '实时监测'
  return <div className="operations">
    <div className="heading">
      {!embedded && <h1>{operationsManagement}</h1>}
      <span className="ops-status" data-state={error ? 'error' : paused || locked ? 'hold' : 'live'}
        title="每 5 秒采样并刷新">{status}</span>
      <div className="grow" />
      {data && <small><time>{clock(data.latest.time)}</time> 更新</small>}
      <div className="ops-actions">
        <IconButton name={locked || paused ? '继续刷新' : '暂停刷新'} icon={locked || paused ? Play : Pause}
          onClick={() => {
            if (locked || paused) { resetCursor(); pause(false); refresh() }
            else pause(true)
          }} />
        <IconButton name="刷新指标" icon={RefreshCw} disabled={loading}
          onClick={() => { resetCursor(); refresh() }} />
      </div>
    </div>
    {error && <div className="ops-error" role="alert">
      <CircleAlert size={16} />{error}{data && '，当前显示上次采样'}
      <button className="link" disabled={loading} onClick={refresh}>重新加载</button>
    </div>}
    {!data && loading && <div className="empty" role="status">正在加载主机指标…</div>}
    {data && <>
      <Overview data={data} />
      <div className="ops-tools">
        <h2>资源趋势</h2>
        {switching ? <small>{loading ? '正在加载…' : '加载失败'}</small> :
        locked && data.points[pinned] ? <button className="link" onClick={resetCursor} title="取消定位">
          <PinOff size={15} />{clock(data.points[pinned].time)}
        </button> : <small>{data.count} 次采样 · {data.step < 60000 ? data.step / 1000 + ' 秒' : data.step / 60000 + ' 分钟'}间隔</small>}
        <div className="grow" />
        {minutes >= 60 && <select className="select" aria-label="统计口径" value={peak ? 'peak' : 'avg'}
          onChange={e => mode(e.target.value === 'peak')}>
          <option value="avg">均值</option><option value="peak">峰值</option>
        </select>}
        <SelectionGroup aria-label="监测时间范围">
          {ranges.map(([value, name]) => <button key={value} className={minutes === value ? 'selected' : ''}
            aria-pressed={minutes === value} onClick={() => { range(value); resetCursor() }}>{name}</button>)}
        </SelectionGroup>
      </div>
      <div className="ops-charts" aria-busy={switching} inert={switching}>
        {charts.map(chart => !expanded || expanded === chart.title ?
          <ResourceChart key={chart.title} chart={chart} points={data.points} step={data.step} peak={peak}
            expanded={!!expanded} expand={() => expand(expanded ? undefined : chart.title)}
            stats={data.summary} inspect={time => {
              const index = data.points.findIndex(point => point.time >= time)
              if (index < 0) return
              if (data.step > 5000) mode(true)
              hover(undefined)
              pin(index)
            }}
            cursor={pinned ?? cursor} hover={hover} pinned={locked} pin={i => { hover(undefined); pin(i) }} /> : null)}
      </div>
      <Details latest={data.latest} />
    </>}
  </div>
}
