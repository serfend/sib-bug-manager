import { useMemo, useState } from 'react'
import { useBrowse } from '../../core/journey'
import { SearchForm } from '../../ui/search-form'
import { CalendarDays, ChevronDown, ChevronRight, GitBranch } from 'lucide-react'
import { issueKey, modules, prioritiesFor, statesFor } from '../../../../shared/workspace.mjs'
import { useApp } from '../../core/workspace'
import { Priority, Status } from '../../ui/issue-fields'
import { IssueOwners } from '../../ui/people'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { SelectionGroup } from '../../ui/controls'
import { QualityCheck, ReleaseCriteria, type ReleaseNavigation } from '../release/quality-check'
import { releaseChecks } from '../release/release-check.mjs'
import { analyze, dayStart, releaseRisk } from './analytics.mjs'

type TrendDays = ReturnType<typeof analyze>['days']

export default function Reports({ release, ...navigation }: ReleaseNavigation & { release: boolean }) {
  return release ? <ReleaseReview {...navigation} /> : <Analytics />
}
const dateLabel = (time: number) => new Date(time).toLocaleDateString('zh-CN')
const formerOwner = (id: number) => '成员 #' + id

function percent(rate: number) {
  if (rate > 0 && rate < 0.001) return '<0.1%'
  if (rate < 1 && rate > 0.999) return '>99.9%'
  return Math.round(rate * 1000) / 10 + '%'
}

function duration(ms: number | null) {
  if (ms === null) return '-'
  if (ms < 60000) return ms ? '< 1 分钟' : '0 分钟'
  if (ms < 3600000) return Math.floor(ms / 60000) + ' 分钟'
  if (ms < 86400000) return Math.round(ms / 360000) / 10 + ' 小时'
  return Math.round(ms / 8640000) / 10 + ' 天'
}

function Trend({ days }: { days: TrendDays }) {
  const { project: { workflow = 'legacy' } } = useApp()
  const states = statesFor(workflow)
  const legacy = workflow === 'legacy'
  const [stock, setStock] = useBrowse('trend', false)
  const [point, select] = useState<number>()
  const [pinned, pin] = useState<string>()
  const [preview, highlight] = useState<string>()
  const focus = preview ?? pinned
  const last = days.length - 1
  const index = Math.min(point ?? last, last)
  const x = (i: number) => (i * 100) / last
  const series = stock
    ? states.map((label, i) => ({ label, color: 's' + i, values: days.map((d) => d.counts[i]) }))
    : [
        { label: '新增', color: 'm0', values: days.map((d) => d.created) },
        { label: workflow === 'kanban' ? '发布' : '关闭', color: 's3', values: days.map((d) => d.closed) },
        { label: legacy ? '重开' : '重新打开', color: legacy ? 's0' : 's4', values: days.map((d) => d.reopened) },
        { label: legacy ? '验证退回' : '拒绝', color: legacy ? 's2' : workflow === 'kanban' ? 's5' : 's6',
          values: days.map((d) => d.rejected) },
      ]
  const peak = Math.max(1, ...series.flatMap((line) => line.values))
  const step = Math.ceil(peak / 4)
  const y = (n: number) => 100 - (n * 25) / step
  const selected = dateLabel(days[index].time)
  const reading = series.map((line) => line.label + ' ' + line.values[index]).join('，')
  return (
    <section className={series.length > 4 ? 'sa-trend sa-expanded' : 'sa-trend'}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        pin(undefined)
        highlight(undefined)
        select(undefined)
      }}>
      <div className="sa-row">
        <h3>缺陷趋势</h3>
        <SelectionGroup aria-label="趋势指标">
          {['每日流转', '日末存量'].map((name, i) => (
            <button
              key={name}
              className={stock === !!i ? 'selected' : ''}
              aria-pressed={stock === !!i}
              onClick={() => {
                if (stock === !!i) return
                setStock(!!i)
                pin(undefined)
                highlight(undefined)
              }}
            >
              {name}
            </button>
          ))}
        </SelectionGroup>
      </div>
      <div className="sa-legend" role="group" aria-label="趋势图例">
        {series.map((line) => (
          <button key={line.label} className={line.color}
            aria-label={'突出显示' + line.label} aria-pressed={pinned === line.label}
            title={pinned === line.label ? '恢复全部曲线' : '突出显示' + line.label}
            data-highlight={focus === line.label || undefined}
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse') highlight(line.label)
            }}
            onPointerLeave={() => highlight(undefined)}
            onClick={() => {
              highlight(undefined)
              pin(pinned === line.label ? undefined : line.label)
            }}>
            <i className={line.color} />
            <span>{line.label}</span>
          </button>
        ))}
      </div>
      <div className="sa-plot" style={{ marginLeft: 18 + String(step * 4).length * 8 }}>
        {[0, 1, 2, 3, 4].map((tick) => (
          <div key={tick} className="sa-gridline" style={{ bottom: tick * 25 + '%' }}>
            <span>{tick * step}</span>
          </div>
        ))}
        <svg key={String(stock) + days.length} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {[...series].sort((a, b) => Number(a.label === focus) - Number(b.label === focus)).map((line) => (
            <polyline
              key={line.label}
              className={line.color}
              data-highlight={focus ? line.label === focus : undefined}
              points={line.values.map((value, i) => x(i) + ',' + y(value)).join(' ')}
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          ))}
        </svg>
        <div className="sa-dates">
          {Array.from({ length: 7 }, (_, tick) => {
            const i = Math.round((last * tick) / 6)
            const date = new Date(days[i].time)
            return (
              <span key={i} style={{ left: x(i) + '%' }}>
                {date.getMonth() + 1}/{date.getDate()}
              </span>
            )
          })}
        </div>
        {point !== undefined && (
          <>
            <div className="sa-cursor" style={{ left: x(index) + '%' }}>
              {series.map((line) => (
                <i key={line.label} className={line.color} style={{ top: y(line.values[index]) + '%' }} />
              ))}
            </div>
            <div
              className="sa-tip"
              role="tooltip"
              style={index > last / 2 ? { right: 100 - x(index) + '%' } : { left: x(index) + '%' }}
            >
              <strong>{selected}</strong>
              {series.map((line) => (
                <span key={line.label} data-highlight={focus === line.label || undefined}>
                  <i className={line.color} />
                  {line.label}
                  <b>{line.values[index]}</b>
                </span>
              ))}
            </div>
          </>
        )}
        <input
          type="range"
          aria-label="趋势日期"
          aria-valuetext={selected + '，' + reading}
          min={0}
          max={last}
          value={index}
          onChange={(e) => select(e.currentTarget.valueAsNumber)}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const value = Math.round(((e.clientX - rect.left) * last) / rect.width)
            select(Math.max(0, Math.min(last, value)))
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') select(undefined)
          }}
          onFocus={() => select(index)}
          onBlur={() => select(undefined)}
        />
      </div>
    </section>
  )
}

function Distribution() {
  const { project, issues, members, go } = useApp()
  const states = statesFor(project.workflow)
  function bars(
    title: string,
    field: 'state' | 'priority' | 'module' | 'owner',
    labels: { id: number; name: string }[],
  ) {
    const counts = new Map<number, number>()
    for (const issue of issues) {
      const ids = field === 'owner' && issue.owner ? ownerIds(issue) : [issue[field]]
      for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    const rows = labels.map(({ id, name }) => ({ id, name, count: counts.get(id) ?? 0 }))
    if (field === 'owner') {
      const known = new Set(labels.map(({ id }) => id))
      for (const [id, count] of counts) {
        if (!known.has(id)) rows.push({ id, name: formerOwner(id), count })
      }
    }
    if (field === 'owner' || field === 'module') rows.sort((a, b) => b.count - a.count)
    return (
      <section className={'chart sa-' + field}>
        <h3>{title}</h3>
        {rows.map(({ id, name, count }) => (
          <button key={id} title={name} onClick={() => go('缺陷管理', { [field]: id })}>
            <span className="truncate">{name}</span>
            <span className="bar">
              <i
                className={field === 'state' ? 's' + id : field === 'priority' ? 'p' + id : ''}
                style={{ width: (count * 100) / (issues.length || 1) + '%' }}
              />
            </span>
            <strong>{count}</strong>
            <small>{percent(count / (issues.length || 1))}</small>
            <ChevronRight size={14} />
          </button>
        ))}
      </section>
    )
  }
  const label = (name: string, id: number) => ({ id, name })
  return (
    <section className="sa-current">
      <div className="sa-row">
        <h2>当前缺陷分布</h2>
        <button className="link" onClick={() => go('缺陷管理')}>
          全部 {issues.length} 条<ChevronRight size={14} />
        </button>
      </div>
      {issues.length || (project.workflow && project.workflow !== 'legacy') ? (
        <div className="charts">
          {bars('缺陷状态', 'state', states.map(label))}
          {bars(
            '优先级分布',
            'priority',
            prioritiesFor(project.defectProfile).map((p, i) => label('P' + i + ' ' + p, i)),
          )}
          {bars('模块分布', 'module', modules.map(label))}
          {bars('负责人分布', 'owner', [{ id: 0, name: '未分配' }, ...members])}
        </div>
      ) : (
        <div className="empty">当前项目暂无缺陷</div>
      )}
    </section>
  )
}

export function Analytics() {
  const { issues, project: { workflow = 'legacy' } } = useApp()
  const legacy = workflow === 'legacy'
  const completion = workflow === 'kanban' ? '发布' : '关闭'
  const [range, choose] = useBrowse('range', 14)
  const today = dayStart(Date.now())
  const report = useMemo(() => analyze(issues, range, Date.now(), workflow), [issues, range, today, workflow])
  const { days, created, closed, reopened, rejected, meanClose, passRate, completionRate } = report
  return (
    <div className="sib-analytics">
      <SearchForm className="sa-row sa-datespan" label="统计时间筛选" onReset={() => choose(14)}>
        <span>
          <CalendarDays size={16} />
          {dateLabel(days[0].time)} 至 {dateLabel(days[range - 1].time)}
        </span>
        <SelectionGroup aria-label="时间范围">
          {[7, 14, 30, 90].map((n) => (
            <button
              key={n}
              className={range === n ? 'selected' : ''}
              aria-pressed={range === n}
              onClick={() => choose(n)}
            >
              近 {n} 天
            </button>
          ))}
        </SelectionGroup>
      </SearchForm>
      <dl className="sa-summary">
        {[
          ['新增缺陷', created],
          [completion + '次数', closed],
          [legacy ? '重开次数' : '重新打开次数', reopened],
          [legacy ? '验证退回' : '拒绝次数', rejected],
          legacy
            ? ['验证通过率', passRate === null ? '-' : percent(passRate), '验证通过次数占本期所有验证结果的比例']
            : ['当前完成率', completionRate === null ? '-' : percent(completionRate),
              '当前处于“' + statesFor(workflow)[3] + '”的缺陷占比'],
          ['平均' + completion + '耗时', duration(meanClose), legacy
            ? '本期每次关闭距创建或最近一次重开的平均时间'
            : '本期每次完成距创建或最近一次离开完成状态的平均时间'],
        ].map(([name, value, title]) => (
          <div key={name} title={title?.toString()}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Trend days={days} />
      <Distribution />
    </div>
  )
}

const riskNames: Record<string, string> = {
  blocked: '阻塞预警',
  review: '需评估',
  clear: '关联项无预警',
  empty: '未评估',
}

type ReleaseDetailsProps = {
  id: number
  list: ReturnType<typeof useApp>['issues']
  report: ReturnType<typeof releaseRisk>
  known: Set<number>
}

function ReleaseDetails({ id, list, report, known }: ReleaseDetailsProps) {
  const { go, open, project: { workflow = 'legacy', defectProfile } } = useApp()
  const pending = workflow === 'legacy' ? '未关闭' : '未完成'
  const { risk, verifying, p0, p1, blockers } = report
  const active = list.filter((issue) => issue.state !== 3)
  const groups = { active, unassigned: active.filter((issue) => issue.owner === 0) }
  type Scope = keyof typeof groups
  const [scope, select] = useBrowse<Scope | undefined>('scope:' + id, undefined)
  const panel = 'release-issues-' + id
  const rows = scope
    ? groups[scope].sort((a, b) => a.priority - b.priority || b.updated - a.updated)
    : blockers

  function toggle(name: Scope) {
    const expanded = scope === name
    return (
      <button
        aria-expanded={expanded}
        aria-controls={expanded ? panel : undefined}
        onClick={() => select(expanded ? undefined : name)}
      >
        {name === 'active' ? pending : '未分配'} {groups[name].length} 条<ChevronDown size={13} />
      </button>
    )
  }

  const items = rows.map((issue) => (
    <button key={issue.id} className="flat-row" onClick={() => open(issue.id)}>
      <span className="dim">{issueKey(issue.id)}</span>
      <Priority value={issue.priority} />
      <strong className="truncate grow" title={issue.title}>{issue.title}</strong>
      <Status value={issue.state} />
      {issue.owner && !issue.owners && !known.has(issue.owner) ? (
        <span className="person">{formerOwner(issue.owner)}</span>
      ) : (
        <IssueOwners issue={issue} />
      )}
      <ChevronRight size={16} />
    </button>
  ))
  return (
    <>
      <div className="sr-stats">
        {toggle('active')}
        <button onClick={() => go('缺陷管理', { version: id, state: 2 })}>
          {statesFor(workflow)[2]} {verifying} 条<ChevronRight size={13} />
        </button>
        {toggle('unassigned')}
      </div>
      {risk === 'review' && <p>仅余 P2 / P3{defectProfile === 'gsx' && ' / P4'} 缺陷，发布前需确认延期处理范围。</p>}
      {scope ? (
        <div id={panel} role="group" aria-label={pending + (scope === 'unassigned' ? '且未分配的缺陷' : '缺陷')}>
          {items.length ? items : <p role="status">所有{pending}缺陷均已分配。</p>}
        </div>
      ) : !!blockers.length && (
        <details open>
          <summary>
            <ChevronDown size={16} />
            阻塞缺陷 {blockers.length} 条<span>{pending} P0：{p0}</span>
            <span>P1：{p1}</span>
          </summary>
          {items}
        </details>
      )}
    </>
  )
}

export function ReleaseReview({ jump, position }: ReleaseNavigation) {
  const { project, issues, members, go } = useApp()
  const { releases, unbound } = useMemo(() => releaseChecks(project, issues), [project, issues])
  const completed = statesFor(project.workflow)[3]
  const known = new Set(members.map((member) => member.id))
  return (
    <div className="sib-release" key={project.id}>
      <ReleaseCriteria />
      <QualityCheck group={unbound} jump={jump} position={position} version={null} />
      {releases.map(({ version, id, archived, group, report, risk }) => {
        const list = group.issues
        if (archived && !list.length && !group.plans.length) return null
        const { closed } = report
        const rate = closed / (list.length || 1)
        return (
          <section key={id} className="version" aria-label={version}>
            <h2>
              <GitBranch size={18} />
              <span className="sr-name">{version}</span>
              {archived && <span className="sr-risk">已归档</span>}
              <span className={'sr-risk sr-' + risk}>{riskNames[risk]}</span>
              <div className="grow" />
              <button className="link" onClick={() => go('缺陷管理', { version: id })}>
                全部 {list.length} 条<ChevronRight size={14} />
              </button>
            </h2>
            <QualityCheck group={group} jump={jump} position={position} version={id} />
            {!list.length ? (
              <p>暂无缺陷记录</p>
            ) : (
              <>
                <div className="sr-progress">
                  <div className="bar">
                    <i style={{ width: rate * 100 + '%' }} />
                  </div>
                  <button onClick={() => go('缺陷管理', { version: id, state: 3 })}>
                    {completed} {closed} / {list.length}（{percent(rate)}）
                  </button>
                </div>
                {closed === list.length ? (
                  <div className="sr-stats">所有缺陷均{project.workflow === 'kanban' ? '已发布' : '已关闭'}</div>
                ) : (
                  <ReleaseDetails id={id} list={list} report={report} known={known} />
                )}
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
