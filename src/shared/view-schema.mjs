import { environmentsFor, modules, prioritiesFor, statesFor } from './workspace.mjs'
import { versionsFor } from './project-versions.mjs'
import { legacyNames, pageTag, tagPage, tagsFor } from './issue-tags.mjs'
import { productModelError } from './product-model.mjs'
import { verificationLabels } from './sample-change.mjs'

import { columnsFor, scopes } from './view-columns.mjs'
import { parseQuery } from './view-query.mjs'
export const pageSizes = [10, 20, 50, 100]
export const nameLimit = 32

// Personal views persist option indices, including the explicit "unspecified" choices.
export const sampleFilterOptions = {
  sampleChanged: ['是', '否', '未注明'],
  sampleVerification: [verificationLabels.inVivo, verificationLabels.inVitro, verificationLabels.both, '未注明'],
}

const options = {
  module: modules,
  ...sampleFilterOptions,
}

export function nameError(name, views, exceptId) {
  const value = name.trim()
  if (!value) return '请输入视图名称'
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return '视图名称含无效字符'
  if (value.length > nameLimit) return '视图名称最多 ' + nameLimit + ' 个字符'
  if (
    value === '默认视图' ||
    views.some((v) => v.id !== exceptId && v.name.toLowerCase() === value.toLowerCase())
  )
    return '视图名称已存在'
  return ''
}

function validFilter([key, value], workflow, profile, catalog, versionCatalog) {
  if (key === 'productModel') return !productModelError(value) && value === value.trim()
  if (!Number.isSafeInteger(value) || value < 0) return false
  if (value > 2147483647) return false
  if (key === 'state') return value < statesFor(workflow).length
  if (key === 'priority') return value < prioritiesFor(profile).length
  if (key === 'environment') return value < environmentsFor(profile).length
  if (key === 'reporter') return value > 0
  if (key === 'tag') return !!tagsFor(catalog)[value]
  if (key === 'version') return !!versionsFor(versionCatalog).items[value]
  return key === 'owner' || (Object.hasOwn(options, key) && value < options[key].length)
}

const pages = ['缺陷管理', '测试计划', '我负责的', '我创建的', '我关注的', ...legacyNames]
const fields = new Set(['page', 'filters', 'q', 'mode', 'sort', 'asc', 'hidden', 'compact', 'size',
  'query', 'scope', 'order', 'pinned', 'planId'])

// The wire format is closed: never store extra data such as issue rows or selections.
export function validSharedView(view, project) {
  return validView(view, pages, project.workflow, project.defectProfile, project.tagCatalog, project.versionCatalog) &&
    Object.keys(view).every((key) => fields.has(key)) &&
    view.q.length <= 512 && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(view.q) &&
    (!view.planId || project.testPlans?.some((plan) => plan.id === view.planId))
}

// Reject a damaged snapshot as a whole: dropping just one filter could broaden a bulk edit.
export function validView(view, pages, workflow, profile, catalog, versionCatalog) {
  if (!view || typeof view.page !== 'string') return false
  const tag = pageTag(view.page)
  if (!pages.includes(view.page) && (tag < legacyNames.length || tagPage(tag) !== view.page)) return false
  const { sortKeys } = columnsFor(profile)
  const { filters, q, mode, sort, asc, hidden, compact, size, order } = view
  // Older layouts must still contain every column that existed before source.
  const columns = Array.isArray(order) && !order.includes('source') ? sortKeys.filter(k => k !== 'source') : sortKeys
  if (view.query !== undefined) {
    if (typeof view.query !== 'string') return false
    try { parseQuery(view.query, profile) } catch { return false }
  }
  const sequence = (keys) => Array.isArray(keys) && new Set(keys).size === keys.length &&
    keys.every((key) => columns.includes(key))
  return (
    filters &&
    typeof filters === 'object' &&
    !Array.isArray(filters) &&
    Object.entries(filters).every((entry) => validFilter(entry, workflow, profile, catalog, versionCatalog)) &&
    (view.page === '测试计划' ? Number.isSafeInteger(view.planId) && view.planId > 0 : view.planId === undefined) &&
    (tag < 0 || filters.tag === tag) &&
    typeof q === 'string' &&
    (mode === '列表' || mode === '看板') &&
    columns.includes(sort) &&
    typeof asc === 'boolean' &&
    Array.isArray(hidden) &&
    (view.scope === undefined || scopes.includes(view.scope)) &&
    (order === undefined || (sequence(order) && order.length === columns.length)) &&
    (view.pinned === undefined || (sequence(view.pinned) && view.pinned.length <= 3 &&
      view.pinned.every((k) => !hidden.includes(k)))) &&
    new Set(hidden).size === hidden.length &&
    hidden.every((k) => k !== 'title' && columns.includes(k)) &&
    typeof compact === 'boolean' &&
    pageSizes.includes(size)
  )
}
