import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { useBrowse } from '../../core/journey'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { Priority, Status } from '../../ui/issue-fields'
import { IssueOwners } from '../../ui/people'
import type { ResponseRow } from './response.mjs'
import { departmentName, duration, outcome, percent, type Department, type Drill } from './response-display'

export function DepartmentTable({ groups, finish, explore }: {
  groups: Department[]; finish: string; explore: (drill: Drill) => void
}) {
  const columns = [
    ['total', '缺陷数'], ['responded', '已响应'], ['pending', '待响应'], ['overdue', '超时未响应'],
    ['average', '平均首次响应'], ['p90', 'P90 响应'], ['rate', '响应达标率'], ['meanClose', '平均' + finish + '时长'],
  ] as const
  type Column = typeof columns[number][0]
  const [sort, order] = useBrowse<{ key: Column; asc: boolean }>('responseSort', { key: 'total', asc: false })
  const sorted = [...groups].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key]
    return x === null || y === null ? Number(x === null) - Number(y === null) : (sort.asc ? x - y : y - x)
  })
  return <section className="re-results">
    <div className="re-head"><h3>部门效率明细</h3>
      <button className="link" onClick={() => explore({})}>查看全部缺陷<ChevronRight size={14} /></button>
    </div>
    <div className="table-wrap">
      <table aria-label="部门效率明细">
        <thead><tr><th>处理部门</th>
          {columns.map(([key, label]) => {
            const active = sort.key === key
            const Icon = !active ? ArrowUpDown : sort.asc ? ArrowUp : ArrowDown
            return <th key={key} aria-sort={active ? sort.asc ? 'ascending' : 'descending' : undefined}>
              <button onClick={() => order({ key, asc: active && !sort.asc })}>{label}<Icon size={13} /></button>
            </th>
          })}
        </tr></thead>
        <tbody>{sorted.map((g) => {
          const { department } = g
          const name = departmentName(department)
          return <tr key={department} onClick={() => explore({ department })}>
            <td><button className="truncate" title={name}>{name}</button></td>
            {(['total', 'responded', 'pending', 'overdue'] as const).map((key) => <td key={key}>
              {g[key] ? <button className={key === 'overdue' ? 're-warn' : ''}
                aria-label={name + ' ' + columns.find(([k]) => k === key)![1] + ' ' + g[key]}
                onClick={(e) => {
                  e.stopPropagation()
                  explore({ department, subset: key === 'total' ? undefined : key })
                }}>{g[key]}</button> : 0}
            </td>)}
            <td>{duration(g.average)}</td><td>{duration(g.p90)}</td>
            <td><span className="re-rate">{g.rate !== null && <i style={{ width: (g.rate * 100) + '%' }} />}
              {percent(g.rate)}</span></td>
            <td>{duration(g.meanClose)}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
  </section>
}

export function ResponseDetails({ rows, title, finish, target, back, page, turn }: {
  rows: ResponseRow[]; title: string; finish: string; target: number
  back: () => void; page: number; turn: (page: number) => void
}) {
  const { open } = useApp()
  const size = 20
  const pages = Math.max(Math.ceil(rows.length / size), 1)
  const current = Math.min(page, pages)
  const start = (current - 1) * size
  return <section className="re-results re-details">
    <div className="re-head">
      <button className="link" onClick={back}><ArrowLeft size={15} />返回统计</button>
      <h3 className="truncate" title={title}>{title}</h3><small>{rows.length} 条</small>
      <div className="grow" />
      {pages > 1 && <div className="re-pages">
        <IconButton icon={ChevronLeft} name="上一页" disabled={current === 1} onClick={() => turn(current - 1)} />
        {current} / {pages}
        <IconButton icon={ChevronRight} name="下一页" disabled={current === pages} onClick={() => turn(current + 1)} />
      </div>}
    </div>
    {!rows.length ? <div className="empty">暂无符合条件的缺陷</div> : <div className="table-wrap">
      <table aria-label="响应缺陷明细">
        <thead><tr>
          <th>缺陷标题</th><th>处理部门</th><th>负责人</th><th>优先级</th><th>状态</th>
          <th>首次响应</th><th>当前等待</th><th>响应结果</th><th>{finish}时长</th>
        </tr></thead>
        <tbody>{rows.slice(start, start + size).map((row) => {
          const { issue, response, wait } = row
          const name = departmentName(row.department)
          const result = outcome(row, target)
          return <tr key={issue.id} onClick={() => open(issue.id, { order: rows.map((r) => r.issue.id) })}>
            <td>
              <button className="truncate" title={issue.title} data-review-id={issue.id}>{issue.title}</button>
              <small>{issueKey(issue.id)} · {stamp(issue.created)}</small>
            </td>
            <td><span className="truncate" title={name}>{name}</span></td>
            <td><IssueOwners issue={issue} source="directory" size={21} /></td>
            <td><Priority value={issue.priority} /></td><td><Status value={issue.state} /></td>
            <td title={response === null ? undefined : stamp(issue.created + response)}>{duration(response)}</td>
            <td>{duration(wait)}</td>
            <td className={result.startsWith('超时') ? 're-warn' : result === '按时响应' ? 're-ok' : ''}>{result}</td>
            <td data-label={finish}>{duration(row.completion)}</td>
          </tr>
        })}</tbody>
      </table>
    </div>}
  </section>
}
