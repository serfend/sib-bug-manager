import { nameError, validView } from '../../../../shared/view-schema.mjs'
import { sortKeys } from './columns.mjs'
export { nameError, nameLimit, pageSizes, sampleFilterOptions } from '../../../../shared/view-schema.mjs'
export const viewKey = (user, project) => 'sib.views.v1.team.' + user + '.' + project

// Keep saved layouts intact while making the new column available in field settings.
export function restoreColumns(view) {
  if (!view.order || view.order.includes('source')) return view
  return { ...view, order: [...view.order, 'source'], hidden: [...view.hidden, 'source'] }
}

/** @param {import('../../../../shared/workspace-types.js').WorkflowKey} [workflow] @param {'gsx'} [profile] */
export function parseViews(raw, pages, workflow, profile, catalog, versionCatalog) {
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
    if (views.some((v) => v.id === id) || nameError(name, views) ||
      !validView(view, pages, workflow, profile, catalog, versionCatalog)) continue
    views.push({ id, name: name.trim(), view: restoreColumns(view) })
  }
  return views
}

export function sameView(a, b) {
  return (
    ['page', 'planId', 'q', 'mode', 'sort', 'asc', 'compact', 'size'].every((k) => a[k] === b[k]) &&
    (a.scope ?? '全部') === (b.scope ?? '全部') && (a.query ?? '') === (b.query ?? '') &&
    (a.order ?? sortKeys).join() === (b.order ?? sortKeys).join() &&
    (a.pinned ?? []).join() === (b.pinned ?? []).join() &&
    a.hidden.length === b.hidden.length &&
    a.hidden.every((key) => b.hidden.includes(key)) &&
    Object.keys(a.filters).length === Object.keys(b.filters).length &&
    Object.entries(a.filters).every(([key, value]) => b.filters[key] === value)
  )
}
