import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight, BriefcaseBusiness, CalendarDays, CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert,
  Globe2, LoaderCircle, Pencil, RefreshCw, RotateCcw, Sun,
} from 'lucide-react'
import {
  chinaYear, firstNoticeYear, holidayMap, holidayTitle, workingDay,
  type HolidayMap, type HolidaySettings,
} from '../../../../shared/holidays.mjs'
import { apiFetch } from '../../core/api'
import { useBrowse } from '../../core/journey'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { addDays, addMonths, weekStart } from './model.mjs'
import './settings.css'

const week = ['一', '二', '三', '四', '五', '六', '日']
const dateText = (date: string) => Number(date.slice(5, 7)) + '月' + Number(date.slice(8)) + '日'
const dateLabel = (date: string) => dateText(date) + ' 周' + week[(new Date(date).getUTCDay() + 6) % 7]
const timestamp = (at: number) => new Date(at).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})
const original = (days: HolidayMap, date: string) => days[date] ? holidayTitle(days[date]) :
  workingDay(date, days) ? '普通工作日' : '周末休息日'

type Change = { action: 'sync'; year: number } | { action: 'automatic'; enabled: boolean } |
  { action: 'adjust'; date: string; work: boolean; name: string } | { action: 'restore'; date: string }

async function settings(actor: number, signal: AbortSignal, change?: Change, rev?: number): Promise<HolidaySettings> {
  const response = await apiFetch('admin/calendar', {
    method: change ? 'POST' : 'GET', signal, headers: { 'X-Sib-Actor': String(actor), 'Content-Type': 'application/json' },
    body: change ? JSON.stringify({ actor, rev, ...change }) : undefined,
  })
  const data = await response.json()
  if (!response.ok) throw Object.assign(Error(data.message || '读取日历配置失败'), { status: response.status })
  return data
}

function Adjustment({ year, start, days, overrides, busy, error, close, save }: {
  year: number; start: string; days: HolidayMap; overrides: HolidayMap; busy: boolean; error: string
  close: () => void; save: (change: Change) => void
}) {
  const [date, setDate] = useState(start)
  const [name, setName] = useState(overrides[start]?.name ?? '')
  const [work, setWork] = useState(overrides[start]?.work ?? !workingDay(date, days))
  const [reset, restore] = useState(false)
  const existing = overrides[date]
  const status = { busy, modified: name !== (existing?.name ?? '') || work !== (existing?.work ?? !workingDay(date, days)) }
  usePageGuard(status)
  function cancel() {
    if (busy) return
    if (reset) restore(false)
    else if (canDiscard(status)) close()
  }
  return <Modal small close={cancel} title={reset ? '恢复默认安排' : existing ? '编辑调整' : '新增调整'} footer={<>
    {existing && !reset && <button className="link holiday-reset" onClick={() => restore(true)} disabled={busy}>
      <RotateCcw size={15} />恢复默认
    </button>}
    <button className="btn" disabled={busy} onClick={cancel}>取消</button>
    <button className="btn primary" form="holiday-form" disabled={busy || !date || (!reset && (!status.modified || !name.trim()))}>
      {reset ? '确认恢复' : '保存调整'}
    </button>
  </>}>
    <form id="holiday-form" onSubmit={e => {
      e.preventDefault()
      save(reset ? { action: 'restore', date } : { action: 'adjust', date, name, work })
    }}>
      {reset ? <div>{date} 将恢复为「{original(days, date)}」，对所有成员生效。</div> : <>
        <label className="field">调整日期
          <input type="date" required value={date} min={year + '-01-01'} max={year + '-12-31'}
            disabled={busy || !!overrides[start]} onChange={e => {
              const next = e.target.value
              setDate(next)
              setWork(overrides[next]?.work ?? !workingDay(next, days))
              if (existing || overrides[next]) setName(overrides[next]?.name ?? '')
            }} />
        </label>
        {date && <div className="holiday-original">默认安排：{original(days, date)}</div>}
        <div className="field">调整为
          <SelectionGroup aria-label="调整类型">
            {[false, true].map(value => <button type="button" key={String(value)} onClick={() => setWork(value)}
              className={work === value ? 'selected' : ''} aria-pressed={work === value} disabled={busy}>
              {value ? <BriefcaseBusiness size={15} /> : <Sun size={15} />}{value ? '上班日' : '休息日'}
            </button>)}
          </SelectionGroup>
        </div>
        <label className="field">调整名称
          <input value={name} onChange={e => setName(e.target.value)} disabled={busy} required maxLength={24}
            placeholder={work ? '例如：项目补班' : '例如：团队调休'} />
        </label>
        <small>对全体成员和工作日重复日程生效，自动同步不会覆盖此调整。</small>
      </>}
      {error && <div role="alert" className="holiday-error">{error}</div>}
    </form>
  </Modal>
}

function Preview({ day, days, choose, edit }: {
  day: string; days: HolidayMap; choose: (date: string) => void; edit: (date: string) => void
}) {
  const first = day.slice(0, 7) + '-01'
  const start = weekStart(first)
  const month = Number(first.slice(5, 7))
  return <section className="holiday-preview" aria-label="月历预览">
    <div className="holiday-preview-head">
      <h2>{first.slice(0, 4)} 年 {month} 月</h2>
      <IconButton name="上个月" icon={ChevronLeft} disabled={month === 1} onClick={() => choose(addMonths(first, -1))} />
      <IconButton name="下个月" icon={ChevronRight} disabled={month === 12} onClick={() => choose(addMonths(first, 1))} />
    </div>
    <div className="holiday-mini">
      {week.map(value => <small key={value}>{value}</small>)}
      {Array.from({ length: 42 }, (_, i) => {
        const date = addDays(start, i)
        const item = days[date]
        if (date.slice(0, 7) !== first.slice(0, 7)) return <span key={date} />
        return <button key={date} aria-label={'调整 ' + date} title={dateLabel(date) + ' · ' + original(days, date)}
          data-kind={item ? item.work ? 'work' : 'rest' : i % 7 > 4 ? 'weekend' : undefined}
          data-custom={item?.custom} aria-current={date === day ? 'date' : undefined} onClick={() => edit(date)}>
          {Number(date.slice(8))}{item && <b>{item.work ? '班' : '休'}</b>}
        </button>
      })}
    </div>
    <div className="holiday-legend">
      <span><i data-kind="rest" />放假</span><span><i data-kind="work" />上班</span><span><i />自定义</span>
    </div>
    <div className="holiday-selected">
      <div className="grow"><strong>{dateLabel(day)}</strong><p>{original(days, day)}</p></div>
      <IconButton name="调整选中日期" icon={Pencil} onClick={() => edit(day)} />
    </div>
  </section>
}

export default function CalendarSettings({ actor, embedded }: { actor: number; embedded?: boolean }) {
  const current = chinaYear()
  const years = Array.from({ length: current + 2 - firstNoticeYear }, (_, i) => current + 1 - i)
  const [selected, choose] = useBrowse('holidayDate', '')
  const [custom, switchTab] = useBrowse('holidayCustom', false)
  const [data, update] = useState<HolidaySettings>()
  const [editing, edit] = useState<string>()
  const [busy, run] = useSubmission()
  const [error, report] = useState('')
  const [notice, notify] = useState('')
  const [retry, reload] = useState(0)
  const preview = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController>(null)
  const year = years.includes(Number(selected.slice(0, 4))) ? Number(selected.slice(0, 4)) : current
  const annual = data?.years[year]
  const groups = annual?.groups ?? []
  const check = data?.checks[year]
  const day = selected.startsWith(year + '-') ? selected : groups[1]?.rest[0] ?? year + '-01-01'
  const days = holidayMap(data?.years ?? {}, data?.overrides)
  const adjustments = Object.keys(data?.overrides ?? {}).filter(date => date.startsWith(year + '-')).sort()
  const count = (key: 'work' | 'rest') => groups.reduce((n, group) => n + group[key].length, 0)
  useEffect(() => {
    const abort = new AbortController()
    controller.current = abort
    report('')
    settings(actor, abort.signal).then(update).catch(() => {
      if (!abort.signal.aborted) report('日历配置加载失败')
    })
    return () => abort.abort()
  }, [actor, retry])
  function handle(change: Change) {
    const signal = controller.current!.signal
    report('')
    notify('')
    void run(async () => {
      try {
        const next = await settings(actor, signal, change, data?.rev)
        update(next)
        if (change.action === 'sync') {
          const result = next.checks[year]
          if (!result?.error && !result?.missing) notify(year + ' 年官方安排已同步')
        } else if (change.action === 'automatic') {
          notify(change.enabled ? '已开启自动同步' : '已关闭自动同步，保留现有安排')
        } else {
          edit(undefined)
          choose(change.date)
          switchTab(change.action !== 'restore' || adjustments.length > 1)
          notify(change.action === 'restore' ? '已恢复默认安排' : '调整已对全体成员生效')
        }
      } catch (e) {
        if (signal.aborted) return
        if (e instanceof Error && 'status' in e && e.status === 409) {
          edit(undefined)
          update(await settings(actor, signal).catch(() => undefined))
        }
        report(e instanceof Error && e.name === 'Error' ? e.message : '暂时无法连接服务器，请重试')
      }
    })
  }
  function setYear(value: number) {
    choose(data?.years[value]?.groups[1]?.rest[0] ?? value + '-01-01')
    notify('')
    report('')
  }
  function focus(date: string) {
    choose(date)
    preview.current?.scrollIntoView({ block: 'nearest' })
  }
  function open(date: string) {
    report('')
    notify('')
    choose(date)
    edit(date)
  }
  if (!data) return <div className="empty">{error || '正在加载日历配置'}
    {error && <button className="link" onClick={() => reload(n => n + 1)}>重试</button>}</div>
  return <div className="holiday-settings">
    <div className="holiday-heading">
      {!embedded && <h1>日历配置</h1>}
      <label className="holiday-auto" title="每天北京时间 03:00 检查本年及下一年">
        自动同步
        <button className="holiday-switch" role="switch" aria-label="自动同步" aria-checked={data.automatic} disabled={busy}
          onClick={() => handle({ action: 'automatic', enabled: !data.automatic })} />
      </label>
      <button className="btn" disabled={busy} title={'从中国政府网同步 ' + year + ' 年安排'}
        onClick={() => handle({ action: 'sync', year })}>
        {busy ? <LoaderCircle className="holiday-spin" size={15} /> : <RefreshCw size={15} />}立即同步
      </button>
      <button className="btn primary" disabled={busy} onClick={() => {
        report('')
        notify('')
        edit(data.overrides[day] ? '' : day)
      }}><CalendarPlus size={16} />新增调整</button>
    </div>
    <div className="holiday-source">
      <Globe2 size={16} />中国大陆
      <span>国务院办公厅</span>
      {annual && <a href={annual.url} target="_blank" rel="noreferrer" title={'发布于 ' + annual.published}>查看通知<ArrowUpRight size={14} /></a>}
      <span className="holiday-status">
        {check?.error ? <CircleAlert size={15} /> : annual && <CheckCircle2 size={15} />}
        {annual?.syncedAt ? '上次同步 ' + timestamp(annual.syncedAt) : annual ? '内置官方安排' : '暂无官方数据'}
      </span>
      {data.automatic && <span>每日 03:00 同步（北京时间）</span>}
    </div>
    {editing === undefined && (error || notice) && <div className={error ? 'holiday-error' : 'holiday-success'} role={error ? 'alert' : 'status'}>
      {error || notice}
    </div>}
    {(check?.error || check?.missing) && <div className="holiday-error" role="alert">
      {check.error || '政策目录未收录该年度通知'}，{annual ? '已保留现有安排' : '暂按周末双休和自定义调整执行'}。
      <small>上次检查 {timestamp(check.at)}</small>
    </div>}
    <div className="holiday-controls">
      <div className="holiday-year">
        <IconButton name="上一年" icon={ChevronLeft} disabled={busy || year === firstNoticeYear} onClick={() => setYear(year - 1)} />
        <select aria-label="配置年份" value={year} disabled={busy} onChange={e => setYear(Number(e.target.value))}>
          {years.map(value => <option value={value} key={value}>{value} 年</option>)}
        </select>
        <IconButton name="下一年" icon={ChevronRight} disabled={busy || year === current + 1} onClick={() => setYear(year + 1)} />
      </div>
      <SelectionGroup aria-label="安排来源">
        <button aria-pressed={!custom} className={!custom ? 'selected' : ''} onClick={() => switchTab(false)}>官方安排</button>
        <button aria-pressed={custom} className={custom ? 'selected' : ''} onClick={() => switchTab(true)}>自定义调整 {adjustments.length}</button>
      </SelectionGroup>
      {!custom && annual && <div className="holiday-counts">
        <span>放假 <b>{count('rest')}</b> 天</span>
        <span>补班 <b>{count('work')}</b> 天</span>
      </div>}
    </div>
    <div className="holiday-body">
      {custom ? <div className="holiday-adjustments">
        {!adjustments.length && <div className="empty"><CalendarDays />该年度暂无自定义调整</div>}
        {adjustments.map(date => <button className="holiday-adjust" key={date} onClick={() => open(date)} disabled={busy}>
          <span className="holiday-tag" data-kind={days[date].work ? 'work' : 'rest'}>{days[date].work ? '班' : '休'}</span>
          <span className="grow"><strong>{days[date].name}</strong><small>{dateLabel(date)}</small></span>
          <Pencil size={15} />
        </button>)}
      </div> : <div className="holiday-table" role="table" aria-label="年度放假调休安排">
        <div role="row" className="holiday-tr holiday-th">
          {['节假日', '放假日期', '天数', '调休上班'].map(text => <span role="columnheader" key={text}>{text}</span>)}
        </div>
        {groups.map(({ name, rest, work }) => {
          const first = rest.find(d => d.startsWith(year + '-'))!
          return <div key={name} role="row" className="holiday-tr" data-current={rest.includes(day) || work.includes(day)}>
            <span role="cell"><button className="holiday-name" onClick={() => focus(first)}>{name}</button></span>
            <span role="cell"><button className="holiday-range" onClick={() => focus(first)}>
              {dateText(rest[0])}{rest.length > 1 && ' 至 ' + dateText(rest.at(-1)!)}
            </button></span>
            <span role="cell"><span className="holiday-duration">{rest.length} 天</span></span>
            <span className="holiday-work" role="cell">
              {work.length ? work.map(date => <button key={date} title={dateLabel(date)}
                onClick={() => focus(date)}>{dateLabel(date)}</button>) : <small>无</small>}
            </span>
          </div>
        })}
        {!annual && <div className="empty"><CalendarDays />该年度暂无官方安排</div>}
      </div>}
      <div ref={preview}>
        <Preview day={day} days={days} choose={choose} edit={open} />
      </div>
    </div>
    {editing !== undefined && <Adjustment year={year} start={editing} overrides={data.overrides} days={holidayMap(data.years)} error={error}
      close={() => { edit(undefined); report('') }} busy={busy} save={handle} />}
  </div>
}
