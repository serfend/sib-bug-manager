// @ts-check
/** @import { Issue, PlanFields, ArchivedPlan } from '../../shared/workspace-types.js' */
/** @import { IssueMutation, MutationContext, WorkspaceWriter } from './repository.js' */
import { discoveryStages, isMediaLink, mainlineChoices, planFields, planScreenshots } from '../../shared/verification-plan.mjs'
import { modules } from '../../shared/workspace.mjs'
import { defectOptionsFor } from '../../shared/defect-fields.mjs'
import { productModelError, productModelsFor, productModelText } from '../../shared/product-model.mjs'
import { check } from './workspace-rules.mjs'

/** @param {PlanFields} plan @returns {PlanFields} */
function documentFields(plan) {
  check(plan && typeof plan === 'object' && !Array.isArray(plan), '验证方案格式不正确')
  check(Object.keys(plan).every((key) => key === 'productModel' || planFields.some((field) => field.key === key)), '验证方案包含未知字段')
  /** @type {PlanFields} */
  const fields = { name: '', steps: '', expected: '', conclusion: '' }
  for (const { key, label, max, required, kind } of planFields) {
    const value = plan[key]
    if (value === undefined && !required) continue
    check(typeof value === 'string' && value.length <= max, label + '应为不超过 ' + max + ' 个字符的文本')
    check(!required || value.trim(), '请填写' + label)
    check(value.isWellFormed() && !value.includes('\0'), label + '含有无效字符')
    if (kind !== 'multiline') check(!/[\r\n]/.test(value), label + '不能换行')
    const text = value.trim()
    if (!text) continue
    if (key === 'mainline') check(mainlineChoices.includes(text), label + '选项无效')
    if (key === 'stage') check(discoveryStages.includes(text), label + '选项无效')
    if (key === 'module') check(modules.includes(text), label + '选项无效')
    if (key === 'issueType') {
      check(defectOptionsFor().category?.includes(text) || defectOptionsFor('gsx').category?.includes(text), label + '选项无效')
    }
    if (key === 'evidence') check(planScreenshots(text).length || isMediaLink(text), '截图或视频链接无效')
    fields[key] = text
  }
  return fields
}

/**
 * @param {Issue} issue
 * @param {Extract<IssueMutation, { kind: 'archivePlan' }>} input
 * @param {MutationContext} context
 * @param {Pick<WorkspaceWriter, 'getProjects'>} repository
 */
export function archivePlan(issue, { project, plan, basedOn }, { user, time }, repository) {
  check(project === undefined || project === issue.project, '缺陷不存在或无权访问', 404)
  // Locked writers can omit all prior events. Keep only the counter on the issue;
  // the immutable document lives in the new audit event's extra fields.
  const previous = issue.planVersion ?? 0
  check(Number.isSafeInteger(previous) && previous >= 0 && previous < Number.MAX_SAFE_INTEGER, '方案版本无效')
  const version = previous + 1
  /** @type {ArchivedPlan} */
  const archivedPlan = { ...documentFields(plan), version }
  if (plan.productModel !== undefined) {
    const error = productModelError(plan.productModel)
    check(!error, error)
    const model = productModelText(plan.productModel)
    if (model) {
      const target = repository.getProjects().find((p) => p.id === issue.project)
      check(target && productModelsFor(target).includes(model), '请选择当前项目目录中的产品型号')
      archivedPlan.productModel = model
    }
  }
  if (basedOn !== undefined) {
    check(Number.isSafeInteger(basedOn) && basedOn > 0 && basedOn <= previous, '来源版本不存在')
    archivedPlan.basedOn = basedOn
  }
  issue.planVersion = version
  issue.rev++
  issue.history.push({ user: user.id, time, action: '归档了验证方案 V' + version, archivedPlan })
}
