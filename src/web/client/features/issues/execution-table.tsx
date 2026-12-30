import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Bug, ClipboardPenLine, History, Pencil } from 'lucide-react'
import { caseHistory, caseResults } from '../../../../shared/defect-fields.mjs'
import type { TestCase } from '../../../../shared/workspace-types'
import { stamp } from '../../core/time'
import { IconButton, Modal } from '../../ui/controls'
import { CaseHistory, casePriority } from './case-runs'
import { executionColumns, executionLabels, type executionData, type ExecutionKey } from './execution-columns.mjs'
import type { ExecutionDisplay } from './execution-toolbar'

type Execute = (item: TestCase, result: number) => void

export function CaseResultSelect({ item, disabled, execute }: { item: TestCase; disabled: boolean; execute: Execute }) {
  return <select disabled={disabled} aria-label={item.code + ' 执行结果'} data-outcome={item.result}
    className={'result-' + item.result} value={item.result} onChange={(e) => execute(item, +e.target.value)}>
    {caseResults.map((r, i) => <option key={r} value={i}>{r}</option>)}
  </select>
}

type TableProps = ExecutionDisplay & {
  planId: number
  issueWriter: boolean
  rows: TestCase[]; data: ReturnType<typeof executionData>; editable: boolean; busy: boolean
  selected: Set<number>; toggleCase: (id: number, checked: boolean) => void
  execute: Execute; record: (item: TestCase) => void; link: (id: number) => void
  edit: (item: TestCase) => void; create: (item: TestCase, run?: number) => void
}

function cellText(key: ExecutionKey, value?: number | string) {
  if (value == null) {
    if (key === 'assignee') return '未指派'
    if (key === 'module') return '无模块'
    return '-'
  }
  if (key === 'executed' || key === 'updated') return stamp(+value)
  if (key === 'version') return 'v' + value
  if (key === 'importance') return casePriority(+value)
  return String(value)
}

export function ExecutionTable({
  planId,
  rows, data, view, update, editable, issueWriter, busy, selected, toggleCase, execute, record, link, edit, create,
}: TableProps) {
  const [historyId, inspect] = useState<number>()
  const current = rows.find((item) => item.id === historyId)
  const container = useRef<HTMLDivElement>(null)
  const [width, resize] = useState(0)
  useLayoutEffect(() => {
    const element = container.current!
    const measure = () => resize(element.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])
  const checkWidth = editable ? 42 : 0
  const actionsWidth = (editable ? 122 : 58) + (issueWriter ? 32 : 0)
  const columns = executionColumns(view.layout, width, checkWidth)
  const tableWidth = columns.reduce((sum, col) => sum + col.size, checkWidth + actionsWidth)
  const fixedWidth = columns.reduce((sum, col) => sum + (col.left == null ? 0 : col.size), checkWidth)
  function cell(item: TestCase, key: ExecutionKey) {
    if (key === 'result') return <CaseResultSelect item={item} disabled={!editable || busy} execute={execute} />
    if (key === 'priority') return <span className={'case-priority-' + (item.priority ?? 'none')}>
      {casePriority(item.priority)}
    </span>
    if (key === 'defects') return <button className="link" aria-label={'关联缺陷 ' + item.code}
      onClick={() => link(item.id)}>{data.value(item, key)} 个缺陷</button>
    const text = cellText(key, data.value(item, key))
    if (key === 'title') return <button className="execution-text link" title={text}
      onClick={() => inspect(item.id)}>{text}</button>
    return <span className="execution-text" title={text}>{text}</span>
  }
  return <>
    <div className="execution-scroll" role="region" aria-label="用例数据表滚动区" tabIndex={0}
      ref={container} style={{ scrollPaddingLeft: fixedWidth }}>
      <table className="execution-table" aria-label="执行用例数据表" style={{ width: tableWidth }}>
        <colgroup>
          {editable && <col style={{ width: checkWidth }} />}
          {columns.map(({ key, size }) => <col key={key} style={{ width: size }} />)}
          <col style={{ width: actionsWidth }} />
        </colgroup>
        <thead><tr>
          {editable && <th scope="col" className="execution-fixed" aria-label="选择" />}
          {columns.map(({ key, left }) => {
            const active = view.sort === key
            const SortIcon = active ? view.asc ? ArrowUp : ArrowDown : ArrowUpDown
            return <th scope="col" key={key} className={left != null ? 'execution-fixed' : undefined} style={{ left }}
              aria-sort={active ? view.asc ? 'ascending' : 'descending' : undefined}>
              <button aria-label={'按' + executionLabels[key] + '排序'}
                onClick={() => update({ sort: key, asc: !active || !view.asc })}>
                {executionLabels[key]}<SortIcon size={14} />
              </button>
            </th>
          })}
          <th scope="col">操作</th>
        </tr></thead>
        <tbody>{rows.map((item) => <tr key={item.id} className={selected.has(item.id) ? 'execution-picked' : undefined}>
          {editable && <td className="execution-fixed">
            <input type="checkbox" aria-label={'选择用例 ' + item.code} disabled={busy}
              checked={selected.has(item.id)} onChange={(e) => toggleCase(item.id, e.target.checked)} />
          </td>}
          {columns.map(({ key, left }) => <td key={key} className={left != null ? 'execution-fixed' : undefined}
            style={{ left }}>{cell(item, key)}</td>)}
          <td><div className="execution-actions">
            <IconButton name={'执行历史 ' + item.code} icon={History} onClick={() => inspect(item.id)} />
            {editable && <>
              <IconButton name={'记录执行 ' + item.code} icon={ClipboardPenLine} disabled={busy} onClick={() => record(item)} />
              <IconButton name={'编辑用例 ' + item.code} icon={Pencil} disabled={busy} onClick={() => edit(item)} />
            </>}
            {issueWriter && <IconButton name={'为 ' + item.code + ' 新建缺陷'} icon={Bug} disabled={busy} onClick={() => create(item)} />}
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>
    {current && <Modal title="执行历史" close={() => inspect(undefined)}>
      <h3 className="execution-caption">{current.code} · {current.title}</h3>
      <CaseHistory code={current.code} source={current.source} history={caseHistory(current)}
        execution={{ planId, caseId: current.id }}
        createDefect={issueWriter && !busy ? (run) => { inspect(undefined); create(current, run) } : undefined} />
    </Modal>}
  </>
}
