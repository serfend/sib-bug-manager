import { useState } from 'react'
import { CalendarRange, ChevronDown } from 'lucide-react'
import { Popup } from '../../ui/controls'
import { bounds, clock, date, presets, type TimeRange } from './log-query'

const localMinute = (time: number) => date(time) + 'T' + clock(time).slice(0, 5)

function RangeEditor({ value, apply, close }: {
  value: TimeRange; apply: (range: TimeRange) => void; close: () => void
}) {
  const now = Date.now()
  const { since, until } = bounds(value, now)
  const [start, setStart] = useState(() => since ? localMinute(since) : date(now) + 'T00:00')
  const [end, setEnd] = useState(() => until ? localMinute(until) :
    value && value !== 'today' ? localMinute(now) : date(now) + 'T23:59')
  const [custom, setCustom] = useState(typeof value === 'object')
  const valid = (input: string) => Date.parse(input) > 0 && localMinute(Date.parse(input)) === input
  const error = !start || !end ? '请选择开始和结束时间' :
    !valid(start) || !valid(end) ? '请选择有效的本地时间' :
      start > end ? '开始时间不能晚于结束时间' : ''
  return <form className="log-range-editor" onChange={() => setCustom(true)} onSubmit={e => {
    e.preventDefault()
    if (!error) apply({ start, end })
  }}>
    <strong>快捷范围</strong>
    <div className="log-presets">
      {(Object.keys(presets) as (keyof typeof presets)[]).map(key =>
        <button key={key} type="button" aria-pressed={!custom && key === value} onClick={() => apply(key)}>{presets[key]}</button>)}
    </div>
    <div className="log-range-title"><strong className={custom ? 'active' : ''}>自定义范围</strong><small>本地时间</small></div>
    <label>开始时间<input type="datetime-local" required value={start} onChange={e => setStart(e.target.value)} /></label>
    <label>结束时间<input type="datetime-local" required value={end} onChange={e => setEnd(e.target.value)} /></label>
    {error && <span role="alert">{error}</span>}
    <div className="log-range-footer">
      <button type="button" className="btn" onClick={close}>取消</button>
      <button type="submit" className="btn primary" disabled={!!error}>应用范围</button>
    </div>
  </form>
}

export function LogTimeRange({ value, change }: { value: TimeRange; change: (range: TimeRange) => void }) {
  const custom = typeof value === 'object'
  const text = custom ? value.start.replace('T', ' ') + ' 至 ' +
    (value.start.slice(0, 10) === value.end.slice(0, 10) ? value.end.slice(11) : value.end.replace('T', ' ')) : presets[value]
  return <Popup name="时间范围" tip={text} wide={346}
    className={'btn log-range' + (value ? ' chosen' : '') + (custom ? ' custom' : '')}
    trigger={<><CalendarRange size={16} /><span>{text}</span><ChevronDown size={14} /></>}>
    {close => <RangeEditor value={value} close={close} apply={range => { change(range); close() }} />}
  </Popup>
}
