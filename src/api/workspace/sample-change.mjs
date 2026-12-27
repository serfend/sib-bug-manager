// @ts-check
/** @import { Issue, SampleChange } from '../../shared/workspace-types.js' */
import {
  sameSampleChange, sampleChangeValues, sampleContentLimit, verificationLabels,
} from '../../shared/sample-change.mjs'
import { check, valid } from './workspace-rules.mjs'

/** @param {Issue} issue @param {SampleChange | undefined} value */
export function applySampleChange(issue, value) {
  check(
    value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).every((key) => ['changed', 'content', 'verification'].includes(key)),
    '样品变更信息格式不正确',
  )
  const { changed, content, verification } = value
  check(changed === undefined || typeof changed === 'boolean', '样品是否变更选项无效')
  check(
    verification === undefined || (typeof verification === 'string' && Object.hasOwn(verificationLabels, verification)),
    '验证类型无效',
  )
  if (changed) {
    check(valid(content, sampleContentLimit), '请填写变更内容，最多 ' + sampleContentLimit + ' 字')
  } else {
    check(content === undefined, '只有样品变更时才能填写变更内容')
  }
  if (sameSampleChange(issue.sampleChange, value)) return ''
  const action = sampleChangeAction(issue.sampleChange, value)
  if (changed === undefined && verification === undefined) delete issue.sampleChange
  else issue.sampleChange = { ...value }
  return action
}

// Activity also appears in notifications. Record changes without copying the free text.
/** @param {SampleChange | undefined} before @param {SampleChange} after */
export function sampleChangeAction(before, after) {
  const labels = sampleChangeValues(after)
  const changes = []
  if (before?.changed !== after.changed) changes.push('样品是否变更：' + labels.changed)
  if (before?.content !== after.content) {
    changes.push(after.changed ? (before?.changed ? '修改了变更内容' : '填写了变更内容') : '清空了变更内容')
  }
  if (before?.verification !== after.verification) changes.push('验证类型：' + labels.verification)
  return changes.join('，')
}
