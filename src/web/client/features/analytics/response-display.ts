import { issueKey, statesFor } from '../../../../shared/workspace.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { downloadCsv } from '../../core/csv'
import { stamp } from '../../core/time'
import type { Member } from '../../core/workspace'
import { bands, hour, type ResponseRow, type byDepartment, type summarize } from './response.mjs'

export type Summary = ReturnType<typeof summarize>
export type Department = ReturnType<typeof byDepartment>[number]
export type Drill = {
  department?: string
  subset?: 'responded' | 'assessed' | 'pending' | 'overdue' | 'closed' | 'unknown' | 'met' | 'late' | 'waiting'
  band?: number
}
export const departmentName = (name: string) => name || '未设置部门'

export function duration(ms: number | null) {
  if (ms === null) return '—'
  if (ms < 60000) return ms ? '<1 分钟' : '0 分钟'
  if (ms < hour) return Math.floor(ms / 60000) + ' 分钟'
  if (ms < 24 * hour) return +(ms / hour).toFixed(1) + ' 小时'
  return +(ms / (24 * hour)).toFixed(1) + ' 天'
}

export function percent(value: number | null) {
  if (value === null) return '—'
  if (value > 0 && value < 0.001) return '<0.1%'
  if (value < 1 && value > 0.999) return '>99.9%'
  return +(value * 100).toFixed(1) + '%'
}

export function drillName(drill: Drill, finish: string) {
  const names = { responded: '已响应', pending: '待响应', assessed: '已考核', overdue: '超时未响应',
    met: '按时响应', late: '超时响应', waiting: '时限内待响应', unknown: '响应记录缺失', closed: '已' + finish }
  return [drill.department !== undefined && departmentName(drill.department),
    drill.subset && names[drill.subset], drill.band !== undefined && bands[drill.band].label]
    .filter(Boolean).join(' · ') || '全部缺陷'
}

export function matchesDrill(row: ResponseRow, drill: Drill, target: number) {
  if (drill.department !== undefined && row.department !== drill.department) return false
  if (drill.band !== undefined && row.band !== drill.band) return false
  switch (drill.subset) {
    case 'responded': return row.response !== null
    case 'met': return row.response !== null && row.response <= target
    case 'late': return row.response !== null && row.response > target
    case 'waiting': return row.wait !== null && row.wait <= target
    case 'pending': return row.wait !== null
    case 'overdue': return row.wait !== null && row.wait > target
    case 'assessed': return row.response !== null || (row.wait !== null && row.wait > target)
    case 'unknown': return row.wait === null && row.response === null
    case 'closed': return row.completion !== null
    default: return true
  }
}

export function outcome(row: ResponseRow, target: number) {
  if (row.response !== null) return row.response <= target ? '按时响应' : '超时响应'
  if (row.wait !== null) return row.wait > target ? '超时未响应' : '待响应'
  return '记录缺失'
}

const minutes = (ms: number | null) => ms === null ? '' : +(ms / 60000).toFixed(2)

export function exportSummary(name: string, departments: Department[], total: Summary, target: number, finish: string) {
  downloadCsv(name, [
    ['处理部门', '缺陷数', '已响应', '待响应', '超时未响应', '响应记录缺失', '目标(分钟)', '按时响应', '考核数',
      '响应达标率', '平均首次响应(分钟)', '中位数(分钟)', 'P90(分钟)', '已' + finish + '样本', '平均' + finish + '时长(分钟)',
      ...bands.map((b) => b.label)],
    ...[...departments, { ...total, department: '合计' }].map((d) => [
      departmentName(d.department), d.total, d.responded, d.pending, d.overdue, d.unknown, minutes(target),
      d.met, d.assessed, d.rate === null ? '' : percent(d.rate), minutes(d.average), minutes(d.median), minutes(d.p90),
      d.closed, minutes(d.meanClose), ...d.counts,
    ]),
  ])
}

export function exportDetails(name: string, rows: ResponseRow[], target: number, finish: string, directory: Member[]) {
  const people = new Map(directory.map((member) => [member.id, member.name]))
  downloadCsv(name, [
    ['编号', '缺陷标题', '处理部门', '部门来源', '负责人', '优先级', '状态', '创建时间', '首次响应时间', '首次响应(分钟)',
      '等待(分钟)', '目标(分钟)', '响应结果', finish + '时长(分钟)'],
    ...rows.map((row) => {
      const { issue, department, response, wait, completion } = row
      return [issueKey(issue.id), issue.title, departmentName(department),
        issue.department ? '缺陷' : department ? '负责人映射' : '',
        ownerIds(issue).map((id) => people.get(id) ?? '前成员 #' + id).join('、') || '未分配',
        'P' + issue.priority, statesFor(issue.workflow)[issue.state], stamp(issue.created),
        response === null ? '' : stamp(issue.created + response), minutes(response), minutes(wait), minutes(target),
        outcome(row, target), minutes(completion)]
    }),
  ])
}
