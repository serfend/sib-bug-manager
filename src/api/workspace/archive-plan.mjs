// @ts-check
/** @import { Issue, PlanFields, ArchivedPlan } from '../../shared/workspace-types.js' */
/** @import { IssueMutation, MutationContext } from './repository.js' */
import { planFields } from '../../shared/verification-plan.mjs'
import { check } from './workspace-rules.mjs'

/** @param {PlanFields} plan @returns {PlanFields} */
function documentFields(plan) {
  check(plan && typeof plan === 'object' && !Array.isArray(plan), '验证方案格式不正确')
  check(Object.keys(plan).every((key) => planFields.some((field) => field.key === key)), '验证方案包含未知字段')
  const fields = { name: '', steps: '', expected: '', conclusion: '' }
  for (const { key, label, max, required } of planFields) {
    const value = plan[key]
    if (value === undefined && !required) continue
    check(typeof value === 'string' && value.length <= max, label + '应为不超过 ' + max + ' 个字符的文本')
    check(!required || value.trim(), '请填写' + label)
    check(value.isWellFormed() && !value.includes('\0'), label + '含有无效字符')
    if (key === 'name') check(!/[\r\n]/.test(value), '方案名称不能换行')
    fields[key] = value.trim()
  }
  return fields
}

/**
 * @param {Issue} issue
 * @param {Extract<IssueMutation, { kind: 'archivePlan' }>} input
 * @param {MutationContext} context
 */
export function archivePlan(issue, { project, plan, basedOn }, { user, time }) {
  check(project === undefined || project === issue.project, '缺陷不存在或无权访问', 404)
  // Locked writers can omit all prior events. Keep only the counter on the issue;
  // the immutable document lives in the new audit event's extra fields.
  const previous = issue.planVersion ?? 0
  check(Number.isSafeInteger(previous) && previous >= 0 && previous < Number.MAX_SAFE_INTEGER, '方案版本无效')
  const version = previous + 1
  /** @type {ArchivedPlan} */
  const archivedPlan = { ...documentFields(plan), version }
  if (basedOn !== undefined) {
    check(Number.isSafeInteger(basedOn) && basedOn > 0 && basedOn <= previous, '来源版本不存在')
    archivedPlan.basedOn = basedOn
  }
  issue.planVersion = version
  issue.rev++
  issue.history.push({ user: user.id, time, action: '归档了验证方案 V' + version, archivedPlan })
}
