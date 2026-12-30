import { useMemo } from 'react'
import { ArrowUpRight, Download, History } from 'lucide-react'
import { caseHistory, caseResults, testLinksOf } from '../../../../shared/defect-fields.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import type { CaseRun, TestPlan } from '../../../../shared/workspace-types'
import { downloadCsv } from '../../core/csv'
import { useBrowse } from '../../core/journey'
import { stamp } from '../../core/time'
import { useApp, type Issue } from '../../core/workspace'
import { MemberPicker, memberOptions } from '../../ui/member-picker'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { localDay } from '../today/tasks.mjs'
import { caseMember, ResultIcon } from './case-runs'

const outcome = (result: number) => result ? caseResults[result] : '重置为未测'
const method = (run: CaseRun) => (run.imported ? '导入 · ' : '') + (run.legacy ? '旧版摘要' : !run.result ? '重置' :
  run.stepResults ? '逐步执行' : '整体执行')
const pageSize = 40

export function ExecutionLog({ plan, issues }: { plan: TestPlan; issues: Issue[] }) {
  const { directory, open, visitPlan, project } = useApp()
  const key = 'execution-log:' + plan.id
  const [filters, setFilters] = useBrowse(key, { query: '', result: '', executor: 0, date: '' })
  const [limit, show] = useBrowse(key + ':limit', pageSize)
  const { query, result, executor, date } = filters
  function update(patch: Partial<typeof filters>) {
    setFilters({ ...filters, ...patch })
    show(pageSize)
  }

  // Round numbers refer to positions in each case's original history, including resets.
  const records = useMemo(() => {
    const links = new Map<string, Set<number>>()
    for (const issue of issues) {
      for (const link of testLinksOf(issue)) {
        if (link.planId !== plan.id || !link.caseId || !link.run) continue
        const id = link.caseId + ':' + link.run
        if (!links.has(id)) links.set(id, new Set())
        links.get(id)!.add(issue.id)
      }
    }
    return plan.cases.flatMap((item) => caseHistory(item).map((run, i) => {
      const id = item.id + ':' + (i + 1)
      return { item, run, number: i + 1, id, defects: Array.from(links.get(id) ?? []) }
    })).sort((a, b) => b.run.executed - a.run.executed || b.number - a.number)
  }, [plan, issues])

  const executors = new Set(records.map(({ run }) => run.executor))
  const term = query.trim().toLowerCase()
  const rows = records.filter(({ item, run }) =>
    (result === '' || run.result === +result) && (!executor || run.executor === executor) &&
    (!date || localDay(new Date(run.executed)) === date) &&
    (!term || [item.title, item.code, item.module, run.note].join(' ').toLowerCase().includes(term) ||
      run.stepResults?.some((step) => step.actual.toLowerCase().includes(term))))

  function exportLog() {
    downloadCsv(plan.name + '-执行记录', [
      ['测试计划', '用例编号', '用例标题', '模块', '版本', '轮次', '记录类型', '执行结果', '执行人', '执行时间',
        '执行备注', '步骤结论与实际结果', '本轮关联缺陷'],
      ...rows.map(({ item, run, number, defects }) => [
        plan.name, item.code, item.title, item.module, run.version ?? '', number, method(run), outcome(run.result),
        caseMember(directory, run.executor), stamp(run.executed), run.note ?? '',
        run.stepResults?.map((step, i) => (i + 1) + '. ' + caseResults[step.result] + ' ' + step.actual).join('\n') ?? '',
        defects.map((id) => issueKey(id)).join('、'),
      ]),
    ])
  }
  const reset = () => update({ query: '', result: '', executor: 0, date: '' })
  return <section className="execution-log" aria-label="计划执行记录">
    <SearchForm className="plan-tools compact" label="执行记录筛选" onReset={reset}
      extra={<button className="btn export-runs" disabled={!rows.length} onClick={exportLog}
        aria-label="导出记录" title="导出筛选结果为 CSV"><Download size={15} /><span>导出记录</span></button>}>
      <SearchInput className="plan-search" value={query} onChange={(query) => update({ query })}
        placeholder="搜索用例、备注或实际结果" />
      <select aria-label="记录结果" value={result} onChange={(e) => update({ result: e.target.value })}>
        <option value="">全部结果</option>
        {caseResults.map((label, i) => <option key={label} value={i}>{outcome(i)}</option>)}
      </select>
      <MemberPicker name="筛选执行人" compact value={executor} onChange={(executor) => update({ executor })}
        options={[{ id: 0, name: '全部执行人' }, ...memberOptions(directory, executors, '成员 #')]} />
      <input type="date" aria-label="执行日期" value={date} onChange={(e) => update({ date: e.target.value })} />
    </SearchForm>
    <div className="log-count" aria-live="polite">共 {rows.length} 条记录</div>
    {rows.slice(0, limit).map(({ id, item, run, number, defects }) => <article className="run-log-row" key={id}>
      <span className="log-outcome" data-outcome={run.result}><ResultIcon result={run.result} />{outcome(run.result)}</span>
      <div>
        <button className="log-case" onClick={() => visitPlan({ project: project.id, plan: plan.id, caseId: item.id, run: number })}>
          {item.code} · {item.title}<ArrowUpRight size={15} />
        </button>
        <div className="log-meta">
          <span>第 {number} 轮</span><span>{method(run)}{run.version != null && ' · v' + run.version}</span>
          {item.module && <span>{item.module}</span>}
          {defects.map((id) => <button className="link" key={id} onClick={() => open(id)}>{issueKey(id)}</button>)}
        </div>
        {run.note && <div className="case-run-note">{run.note}</div>}
        {run.stepResults && <details open={!!term && run.stepResults.some((s) => s.actual.toLowerCase().includes(term))}>
          <summary>执行步骤 · {run.stepResults.length}</summary>
          {run.stepResults.map((step, i) => <div className="log-step" key={i}>
            <span>步骤 {i + 1}</span><b data-outcome={step.result}>{caseResults[step.result]}</b>
            <span>{step.actual || '未填写实际结果'}</span>
          </div>)}
        </details>}
      </div>
      <div className="log-author">{caseMember(directory, run.executor)}<small>{stamp(run.executed)}</small></div>
    </article>)}
    {rows.length > limit && <button className="btn log-more" onClick={() => show(limit + pageSize)}>加载更多记录</button>}
    {!rows.length && <div className="empty"><History />{records.length ? '没有符合条件的记录' : '暂无执行记录'}
      {!!records.length && <button className="link" onClick={reset}>清空筛选</button>}</div>}
  </section>
}
