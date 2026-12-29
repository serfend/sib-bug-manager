// @ts-check
/** @import { DefectFields, TestCase, TestLink, TestPlan } from '../../../../shared/workspace-types.js' */
import {
  caseHistory, linkedTest, sameTestLink, testLinkKey, testLinksOf,
} from '../../../../shared/defect-fields.mjs'

export const maxTestLinks = 50

/** @param {DefectFields} a @param {DefectFields} b */
export function sameTestLinks(a, b) {
  const left = testLinksOf(a)
  const right = testLinksOf(b)
  return left.length === right.length && left.every((link, i) => sameTestLink(link, right[i]))
}

/** @param {TestCase} item */
export function linkableRuns(item) {
  // Reset events occupy a history slot even though they cannot be linked.
  return caseHistory(item).flatMap((run, i) => run.result ? [{ number: i + 1, run }] : [])
}

/** @param {TestPlan[]} plans @param {TestLink[]} links */
export function testLinkError(plans, links) {
  if (links.length > maxTestLinks) return '最多可添加 ' + maxTestLinks + ' 条测试关联'
  const seen = new Map()
  for (const [index, link] of links.entries()) {
    const key = testLinkKey(link)
    const label = '第 ' + (index + 1) + ' 条测试关联'
    if (seen.has(key)) return label + '与第 ' + seen.get(key) + ' 条重复'
    seen.set(key, index + 1)
    const { plan, item } = linkedTest(plans, link)
    if (!plan || (link.caseId !== undefined && !item)) return label + '的计划或用例已不可用'
    if (link.run !== undefined && (!item || !caseHistory(item)[link.run - 1]?.result))
      return label + '的执行轮次已不可用'
  }
  return ''
}
