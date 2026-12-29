// @ts-check
/** @import { DefectFields, Issue, TestLink, TestPlan } from '../../shared/workspace-types.js' */
import { caseHistory, caseResults, linkedTest, sameTestLink, testLinkKey, testLinksOf } from '../../shared/defect-fields.mjs'
import { check } from './workspace-rules.mjs'

/** @param {number} id */
const positive = (id) => Number.isSafeInteger(id) && id > 0

/** @param {TestLink} link @param {TestPlan[]} plans @returns {TestLink} */
function resolveLink(link, plans) {
  check(link && typeof link === 'object' && !Array.isArray(link) &&
    Object.keys(link).every((key) => key === 'planId' || key === 'caseId' || key === 'run') &&
    positive(link.planId) && (link.caseId === undefined || positive(link.caseId)), '测试关联无效')
  const { plan, item } = linkedTest(plans, link)
  check(plan && (link.caseId === undefined || item), '请选择同一项目中的计划和用例')
  const { run } = link
  if (run !== undefined) {
    check(item && positive(run), '请选择用例及有效的执行轮次')
    // A reset occupies its original history position, but is not an execution target.
    const entry = caseHistory(item)[run - 1]
    check(entry && positive(entry.result) && caseResults[entry.result], '执行轮次不存在或已选择重置记录')
  }
  return { planId: plan.id, ...(item && { caseId: item.id }), ...(run !== undefined && { run }) }
}

/** @param {TestLink[]} links @param {TestPlan[]} plans */
function describe(links, plans) {
  return links.map((link) => {
    const { plan, item } = linkedTest(plans, link)
    const names = links.length <= 3
    const parts = ['#' + link.planId + (names && plan ? ' ' + plan.name : '')]
    if (link.caseId !== undefined) parts.push('用例 #' + link.caseId + (names && item ? ' ' + item.code : ''))
    if (link.run !== undefined) parts.push('第' + link.run + '次执行')
    return parts.join(' / ').replaceAll('，', ',')
  }).join('、')
}

/**
 * @param {Issue} issue
 * @param {DefectFields} fields
 * @param {TestPlan[]} plans Plans from the issue's project, never the request's project.
 */
export function applyTestLinks(issue, fields, plans) {
  const previous = testLinksOf(issue)
  let requested
  if (Object.hasOwn(fields, 'testLinks')) {
    check(!Object.hasOwn(fields, 'testLink'), '不能同时提交单条和多条测试关联')
    requested = fields.testLinks === null ? [] : fields.testLinks
    check(Array.isArray(requested), '测试关联必须是列表')
  } else {
    // Older clients know only the first link. Clearing it promotes the next one.
    check(fields.testLink !== undefined, '测试关联无效')
    const remaining = previous.slice(1)
    requested = fields.testLink === null ? remaining : [fields.testLink, ...remaining]
  }
  check(requested.length <= 50, '每个缺陷最多关联 50 条测试记录')
  const next = Array.from(requested, (link) => resolveLink(link, plans))
  const keys = new Set(next.map(testLinkKey))
  check(keys.size === next.length, '不能重复关联同一条测试记录')
  if (previous.length === next.length && previous.every((link, i) => sameTestLink(link, next[i]))) return ''

  if (next.length) issue.testLink = next[0]
  else delete issue.testLink
  if (next.length > 1) issue.testLinks = next
  else delete issue.testLinks

  const removed = previous.filter((link) => !keys.has(testLinkKey(link)))
  const actions = []
  if (removed.length) actions.push('取消了测试关联 ' + describe(removed, plans))
  if (next.length) {
    const reordered = !removed.length && previous.length === next.length
    const action = reordered ? '调整了测试关联顺序：' : previous.length ? '当前关联测试计划 ' : '关联测试计划 '
    actions.push(action + describe(next, plans))
  }
  return actions.join('；')
}
