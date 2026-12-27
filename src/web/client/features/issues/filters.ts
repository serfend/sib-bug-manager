import { issueKey, modules, tags } from '../../../../shared/workspace.mjs'
import { productModelText } from '../../../../shared/product-model.mjs'
import type { Issue, Field, Filter } from '../../core/workspace'

export function filterIssues(issues: Issue[], filter: Filter, search: string) {
  const q = search.toLowerCase().trim()
  const key = /^(?:sib-|#)(\d+)$/.exec(q)
  const { productModel, ...numeric } = filter
  const criteria = Object.entries(numeric)
  return issues.filter((i) => {
    if (key && i.id !== Number(key[1])) return false
    if (productModel !== undefined && productModelText(i.productModel) !== productModel) return false
    const matches = criteria.every(([k, v]) =>
      k === 'tag' ? i.tags.includes(v) : i[k as Field & keyof Issue] === v,
    )
    if (!matches || !q || key) return matches
    if (productModelText(i.productModel).toLowerCase().includes(q)) return true
    return [issueKey(i.id), i.title, i.description, modules[i.module], ...i.tags.map((t) => tags[t])]
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
}
