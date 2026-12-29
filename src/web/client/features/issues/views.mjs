import { environments, modules, priorities, states, tags, versions } from '../../../../shared/workspace.mjs'
import { productModelError } from '../../../../shared/product-model.mjs'
import { verificationLabels } from '../../../../shared/sample-change.mjs'

export const sortKeys = /** @type {const} */ ([
  'id',
  'title',
  'priority',
  'state',
  'module',
  'owner',
  'updated',
])
export const pageSizes = [10, 20, 50]
export const nameLimit = 32
export const viewKey = (user, project) => 'sib.views.v1.team.' + user + '.' + project

// Personal views persist option indices, including the explicit "unspecified" choices.
export const sampleFilterOptions = {
  sampleChanged: ['是', '否', '未注明'],
  sampleVerification: [verificationLabels.inVivo, verificationLabels.inVitro, verificationLabels.both, '未注明'],
}

const options = {
  state: states,
  priority: priorities,
  module: modules,
  version: versions,
  environment: environments,
  tag: tags,
  ...sampleFilterOptions,
}

export function nameError(name, views, exceptId) {
  const value = name.trim()
  if (!value) return '请输入视图名称'
  if (value.length > nameLimit) return '视图名称最多 ' + nameLimit + ' 个字符'
  if (
    value === '默认视图' ||
    views.some((v) => v.id !== exceptId && v.name.toLowerCase() === value.toLowerCase())
  )
    return '视图名称已存在'
  return ''
}

function validFilter([key, value]) {
  if (key === 'productModel') return !productModelError(value) && value === value.trim()
  if (!Number.isSafeInteger(value) || value < 0) return false
  if (key === 'reporter') return value > 0
  return key === 'owner' || (Object.hasOwn(options, key) && value < options[key].length)
}

// Reject a damaged snapshot as a whole: dropping just one filter could broaden a bulk edit.
function validView(view, pages) {
  if (!view || !pages.includes(view.page)) return false
  const { filters, q, mode, sort, asc, hidden, compact, size } = view
  return (
    filters &&
    typeof filters === 'object' &&
    !Array.isArray(filters) &&
    Object.entries(filters).every(validFilter) &&
    (!tags.includes(view.page) || filters.tag === tags.indexOf(view.page)) &&
    typeof q === 'string' &&
    (mode === '列表' || mode === '看板') &&
    sortKeys.includes(sort) &&
    typeof asc === 'boolean' &&
    Array.isArray(hidden) &&
    new Set(hidden).size === hidden.length &&
    hidden.every((k) => k !== 'title' && sortKeys.includes(k)) &&
    typeof compact === 'boolean' &&
    pageSizes.includes(size)
  )
}

export function parseViews(raw, pages) {
  let records
  try {
    records = JSON.parse(raw)
  } catch {
    return []
  }
  const views = []
  if (!Array.isArray(records)) return views
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || !record.id || typeof record.name !== 'string') continue
    const { id, name, view } = record
    if (views.some((v) => v.id === id) || nameError(name, views) || !validView(view, pages)) continue
    views.push({ id, name: name.trim(), view })
  }
  return views
}

export function sameView(a, b) {
  return (
    ['page', 'q', 'mode', 'sort', 'asc', 'compact', 'size'].every((k) => a[k] === b[k]) &&
    a.hidden.length === b.hidden.length &&
    a.hidden.every((key) => b.hidden.includes(key)) &&
    Object.keys(a.filters).length === Object.keys(b.filters).length &&
    Object.entries(a.filters).every(([key, value]) => b.filters[key] === value)
  )
}
