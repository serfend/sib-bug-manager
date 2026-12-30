// @ts-check
/** @import { DefectSource, Issue, Member, TestPlan } from '../../../../shared/workspace-types.js' */
import { environmentsFor, issueKey, modules, prioritiesFor, statesFor } from '../../../../shared/workspace.mjs'
import { versionsFor } from '../../../../shared/project-versions.mjs'
import { tagsFor } from '../../../../shared/issue-tags.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { defectOptionsFor, testLinksOf } from '../../../../shared/defect-fields.mjs'
import { sourceKey, sourceTypes } from '../../../../shared/defect-sources.mjs'
import { sampleChangeValues } from '../../../../shared/sample-change.mjs'

import { columnLabels } from '../../../../shared/view-columns.mjs'
export * from '../../../../shared/view-columns.mjs'
/** @typedef {keyof typeof columnLabels} Column */

/** @param {Issue[]} issues @param {'department' | 'affiliation'} key */
export function gsxSuggestions(issues, key) {
  return [...new Set(issues.map((issue) => issue[key]?.trim() ?? '').filter(Boolean))]
}

/** @param {number} value */
function day(value) {
  const date = new Date(value)
  return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

/** @param {Member[]} directory @param {TestPlan[]} plans @param {DefectSource[]} sources */
export function issueColumns(directory, plans, tags = tagsFor(), versions = versionsFor().items, sources = []) {
  const names = new Map(directory.map((m) => [m.id, m.name]))
  const sourcesById = new Map(sources.map(item => [item.id, item]))
  const planNames = new Map(plans.map((p) => [p.id, p.name]))
  const codes = new Map(plans.map((p) => [p.id, new Map(p.cases.map((c) => [c.id, c.code]))]))
  const name = (/** @type {number} */ id) => id ? names.get(id) ?? '成员 #' + id : '未分配'
  /** @param {Issue} i */
  function linkedSources(i) {
    return (i.sourceIds ?? []).map(id => sourcesById.get(id)).filter(item => item !== undefined)
  }
  /** @param {Issue} i */
  function sourceTitle(i) {
    return linkedSources(i).map(item =>
      [sourceTypes[item.type].name, sourceKey(item), item.reference, item.title].filter(Boolean).join(' · ')
    ).join('\n')
  }
  /** @param {Issue} i @param {'plan' | 'caseCode' | 'owner' | 'source'} key @returns {string[]} */
  function values(i, key) {
    if (key === 'owner') return i.owner ? ownerIds(i).map(name) : [name(0)]
    if (key === 'source') return [...new Set(linkedSources(i).map(item => sourceTypes[item.type].name))]
    const result = /** @type {Set<string>} */ (new Set())
    for (const { planId, caseId } of testLinksOf(i)) {
      const value = key === 'plan' ? planNames.get(planId) : caseId && codes.get(planId)?.get(caseId)
      if (value) result.add(value)
    }
    return [...result]
  }
  /** @param {Issue} i @param {Column} key @returns {string} */
  function text(i, key) {
    switch (key) {
      case 'id': return issueKey(i.id)
      case 'priority': return 'P' + i.priority + ' ' + prioritiesFor(i.defectProfile)[i.priority]
      case 'state': return statesFor(i.workflow)[i.state] ?? ''
      case 'module': return modules[i.module]
      case 'version': return versions[i.version]?.name ?? '版本不可用'
      case 'environment': return environmentsFor(i.defectProfile)[i.environment]
      case 'tester': return i.defectProfile === 'gsx' && i.tester ? name(i.tester) : ''
      case 'department': case 'affiliation': return i.defectProfile === 'gsx' ? i[key] ?? '' : ''
      case 'owner': case 'source': return values(i, key).join('、')
      case 'reporter': return name(i[key])
      case 'tags': return i.tags.map((t) => tags[t]?.name).join('、')
      case 'followers': return i.followers.map(name).join('、')
      case 'created': case 'updated': return day(i[key])
      case 'plan': case 'caseCode': return values(i, key).join('、')
      case 'sampleChanged': return sampleChangeValues(i.sampleChange).changed
      case 'sampleVerification': return sampleChangeValues(i.sampleChange).verification
      default: return i[key] ?? ''
    }
  }
  /** @param {Issue} i @param {Column} key */
  function order(i, key) {
    switch (key) {
      case 'id': case 'created': case 'updated': case 'state': case 'priority': case 'module': return i[key]
      case 'severity': case 'frequency': return i[key] ? defectOptionsFor(i.defectProfile)[key]?.indexOf(i[key]) : undefined
      default: return text(i, key) || undefined
    }
  }
  const collator = new Intl.Collator('zh-CN', { numeric: true })
  /** @param {Column} key @param {boolean} asc */
  function compare(key, asc) {
    /** @param {Issue} a @param {Issue} b */
    return (a, b) => {
      const x = order(a, key)
      const y = order(b, key)
      if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined)
      const diff = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
      return asc ? diff : -diff
    }
  }
  return { text, compare, values, sourceTitle }
}
