import { issueKey, modules, statesFor } from '../../../../shared/workspace.mjs'
import { tagScope, tagsFor } from '../../../../shared/issue-tags.mjs'
import { versionsFor } from '../../../../shared/project-versions.mjs'
import { productModelText } from '../../../../shared/product-model.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { sampleChangeValues } from '../../../../shared/sample-change.mjs'
import { traceValues } from '../../../../shared/product-trace.mjs'
import type { Issue, Field, Filter, Member } from '../../core/workspace'
import { sampleFilterOptions } from './views.mjs'
import type { View } from './view-controls'

export function filterIssues(issues: Issue[], filter: Filter, search: string, scope: View['scope'] = '全部',
  directory: Member[] = [], tags = tagsFor(), versions = versionsFor().items) {
  const q = search.toLowerCase().trim()
  const key = scope === '标题' ? null : /^(?:sib-|#)(\d+)$/.exec(q)
  const { productModel, sampleChanged, sampleVerification, ...numeric } = filter
  const criteria = Object.entries(numeric)
  const names = q && scope === '全部' ? new Map(directory.map((m) => [m.id, m.name])) : undefined
  return issues.filter((i) => {
    if (key && i.id !== Number(key[1])) return false
    if (productModel !== undefined && productModelText(i.productModel) !== productModel) return false
    if (sampleChanged !== undefined || sampleVerification !== undefined) {
      const { changed, verification } = sampleChangeValues(i.sampleChange)
      if (sampleChanged !== undefined && changed !== sampleFilterOptions.sampleChanged[sampleChanged])
        return false
      if (
        sampleVerification !== undefined &&
        verification !== sampleFilterOptions.sampleVerification[sampleVerification]
      ) return false
    }
    const matches = criteria.every(([k, v]) =>
      k === 'owner' ? v === 0 ? !i.owner : ownerIds(i).includes(v) :
      k === 'tag' ? tagScope(tags, i.tags).includes(v) : i[k as Field & keyof Issue] === v,
    )
    if (!matches || !q || key) return matches
    if (scope === '标题') return i.title.toLowerCase().includes(q)
    if (scope === '编号') return /^\d+$/.test(q) ? i.id === +q : issueKey(i.id).toLowerCase().includes(q)
    if (ownerIds(i).some((id) => names?.get(id)?.toLowerCase().includes(q))) return true
    if (productModelText(i.productModel).toLowerCase().includes(q)) return true
    if (i.transferDepartment?.toLowerCase().includes(q)) return true
    if (traceValues(i).some((text) => text.toLowerCase().includes(q))) return true
    if (i.defectProfile === 'gsx' && [i.tester && names?.get(i.tester), i.department, i.affiliation,
      i.severity, i.frequency, i.category, i.foundVersion, i.fixedVersion]
      .some((text) => text && text.toLowerCase().includes(q))) return true
    return [issueKey(i.id), i.title, i.description, statesFor(i.workflow)[i.state], modules[i.module],
      versions[i.version]?.name, ...tagScope(tags, i.tags).map((t) => tags[t]?.name)]
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
}
