// @ts-check
/** @import { Issue, Member } from '../../../../shared/workspace-types.js' */
import { testLinksOf } from '../../../../shared/defect-fields.mjs'
import { canManageDuplicate } from '../../../../shared/permissions.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { profileSimilarity, titleProfile } from './duplicates.mjs'

/** @param {Issue} source @param {Issue[]} issues @param {Member} user @param {string} query */
export function duplicateOptions(source, issues, user, query) {
  if (source.duplicateOf || source.duplicateSources?.length) return []
  const profile = titleProfile(source.title)
  const cases = new Set(testLinksOf(source).filter((l) => l.caseId).map((l) => l.planId + ':' + l.caseId))
  const term = query.trim().toLowerCase()
  const matches = []
  for (const issue of issues) {
    if (issue.id === source.id || issue.duplicateOf || !canManageDuplicate(user, source, issue)) continue
    const key = issueKey(issue.id).toLowerCase()
    const exactId = key === term || String(issue.id) === term
    if (term && !exactId && !key.includes(term) && !issue.title.toLowerCase().includes(term)) continue
    const candidate = titleProfile(issue.title)
    const sameTitle = issue.title === source.title || (!!profile && candidate?.text === profile.text)
    const title = sameTitle ? 1 : profileSimilarity(profile, candidate)
    const sameCase = cases.size > 0 && testLinksOf(issue).some((l) => cases.has(l.planId + ':' + l.caseId))
    if (!term && title <= 0.48 && !sameCase) continue
    const sameModule = issue.module === source.module
    const sameVersion = issue.version === source.version
    const reasons = [
      sameTitle ? '标题相同' : title > 0.48 && '标题相似 ' + Math.round(title * 100) + '%',
      sameCase && '同一用例', sameModule && '同模块', sameVersion && '同版本',
    ].filter(Boolean).join(' · ')
    const score = Number(exactId) * 4 + Number(sameTitle) + title +
      Number(sameCase) * 0.4 + Number(sameModule) * 0.08 + Number(sameVersion) * 0.04
    matches.push({ issue, score, reasons })
  }
  return matches.sort((a, b) => b.score - a.score || a.issue.id - b.issue.id)
}
