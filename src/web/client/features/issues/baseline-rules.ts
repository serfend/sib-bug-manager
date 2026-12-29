import type { TestBaseline, TestPlan } from '../../../../shared/workspace-types'

export function freezeError(plan?: TestPlan) {
  if (!plan) return '暂无可冻结的测试计划'
  if (!plan.cases.length) return '当前计划暂无用例，无法冻结基线'
  if (plan.cases.length > 500) return '当前计划超过 500 个用例，无法冻结基线'
  if (plan.cases.some((item) => !item.source)) return '当前计划含手工用例，无法冻结基线'
  return ''
}

export function reviewProgress(baseline: TestBaseline) {
  const completed = baseline.completed != null
  const total = baseline.items.length
  const reviewed = baseline.decisions.length
  const passed = baseline.decisions.filter((d) => d.result === '通过').length
  const rejected = reviewed - passed
  const ready = total > 0 && reviewed === total
  const approved = completed && ready && passed === total
  const status = !completed ? '评审中' : approved ? '已通过' : '已驳回'
  return { completed, total, reviewed, passed, rejected, ready, approved, status }
}
