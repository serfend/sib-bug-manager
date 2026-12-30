// @ts-check
/** @import { Issue, LibraryHit, Member, Project, TestBaseline } from '../../../../shared/workspace-types.js' */
/** @import { JumpTarget } from '../../core/navigation.js' */
import { hasAccess, hasWorkspaceAccess } from '../../../../shared/permissions.mjs'
import { caseResults } from '../../../../shared/defect-fields.mjs'
import { traceValues } from '../../../../shared/product-trace.mjs'
import { issueKey, modules, statesFor } from '../../../../shared/workspace.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { versionsFor } from '../../../../shared/project-versions.mjs'
import { tagScope, tagsFor } from '../../../../shared/issue-tags.mjs'
import { planProgress } from '../issues/plan-metrics.mjs'

export const finderTypes = {
  issue: '缺陷', project: '项目', plan: '测试计划', case: '测试用例', baseline: '测试基线', library: '库用例',
}
/** @typedef {keyof typeof finderTypes} Kind */
/**
 * @typedef {object} Entry
 * @property {Kind} kind
 * @property {JumpTarget} target
 * @property {number} id
 * @property {string} title
 * @property {string} code
 * @property {string} status
 * @property {string} detail
 * @property {number} updated
 */

/** @param {string} text */
function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[‐‑–—]/g, '-').trim().replace(/\s+/g, ' ')
}

/** @param {Project} project @param {Entry} entry @param {(string | undefined)[]} extra */
function searchable(project, entry, extra) {
  const { kind, id, title, code, status, detail, target } = entry
  const parent = target.kind === 'plan' ? target.plan : ''
  return {
    ...entry, key: [kind, project.id, parent, id].join(':'),
    project: project.id, projectName: project.name,
    name: normalize(title), number: normalize(code),
    context: normalize([finderTypes[kind], project.name, status, detail, ...extra].join(' ')),
  }
}
/** @typedef {ReturnType<typeof searchable>} FinderItem */

/** @param {LibraryHit[]} hits @param {Map<number, Pick<Project, 'id' | 'name'>>} scopes */
export function libraryIndex(hits, scopes) {
  return hits.flatMap(({ project, id, code, title, updated, version }) => {
    const scope = scopes.get(project)
    return scope ? [searchable(scope, {
      kind: 'library', target: { kind: 'library', project, id }, id, code, title, updated,
      status: 'v' + version, detail: '',
    }, [])] : []
  })
}

/**
 * Build only from the current snapshot. Plans and their cases have project-local IDs.
 * @param {{ projects: Project[], rows: Issue[], user: Member, directory: Member[] }} data
 * @param {(baseline: TestBaseline) => { status: string }} reviewProgress
 */
export function finderIndex({ projects, rows, user, directory }, reviewProgress) {
  const visible = new Map(projects.filter((p) => hasAccess(user, p.id))
    .map((project) => [project.id, { project, issues: 0, updated: 0, tags: tagsFor(project.tagCatalog) }]))
  const names = new Map(directory
    .filter((m) => hasWorkspaceAccess(m) || m.projects?.some((id) => visible.has(id)))
    .map((m) => [m.id, m.name]))
  const person = (/** @type {number | null | undefined} */ id) => id ? names.get(id) ?? '' : ''
  /** @type {FinderItem[]} */
  const index = []
  for (const row of rows) {
    const scope = visible.get(row.project)
    if (!scope) continue
    const { project } = scope
    scope.issues++
    scope.updated = Math.max(scope.updated, row.updated)
    const gsx = (project.defectProfile ?? row.defectProfile) === 'gsx'
    index.push(searchable(project, {
      kind: 'issue', target: { kind: 'issue', id: row.id }, id: row.id,
      title: row.title, code: issueKey(row.id), updated: row.updated,
      status: statesFor(row.workflow ?? project.workflow)[row.state] ?? '',
      detail: row.owner ? ownerIds(row).map(person).filter(Boolean).join('、') : '未分配',
    }, [
      person(row.reporter), modules[row.module], versionsFor(project.versionCatalog).items[row.version]?.name,
      row.productModel, 'P' + row.priority,
      ...tagScope(scope.tags, row.tags).map((id) => scope.tags[id]?.name),
      row.category, row.severity, row.foundVersion, row.fixedVersion,
      ...traceValues(row),
      ...(gsx ? [person(row.tester), row.department, row.affiliation] : []), row.description,
    ]))
  }

  for (const scope of visible.values()) {
    const { project, issues } = scope
    const plans = project.testPlans ?? []
    for (const plan of plans) {
      const target = /** @type {const} */ ({ kind: 'plan', project: project.id, plan: plan.id })
      let updated = 0
      for (const item of plan.cases) {
        const time = item.history?.at(-1)?.executed ?? item.executed ?? 0
        updated = Math.max(updated, time)
        index.push(searchable(project, {
          kind: 'case', target: { ...target, caseId: item.id }, id: item.id,
          title: item.title, code: item.code, status: caseResults[item.result], updated: time, detail: plan.name,
        }, [item.module, person(item.assignee), person(item.executor)]))
      }
      const { tested, total } = planProgress(plan.cases)
      const status = plan.details?.state ?? (!tested ? '未开始' : tested === total ? '已完成' : '进行中')
      index.push(searchable(project, {
        kind: 'plan', target, id: plan.id, title: plan.name, code: '', status, updated,
        detail: '已测 ' + tested + '/' + total,
      }, [person(plan.details?.owner), plan.details?.category, plan.details?.summary]))
      scope.updated = Math.max(scope.updated, updated)
    }
    for (const baseline of project.baselines ?? []) {
      const updated = baseline.decisions.reduce((time, d) => Math.max(time, d.time), baseline.completed ?? baseline.created)
      index.push(searchable(project, {
        kind: 'baseline', target: { kind: 'baseline', project: project.id, baseline: baseline.id },
        id: baseline.id, title: baseline.name, code: '', status: reviewProgress(baseline).status, updated,
        detail: baseline.planName,
      }, [person(baseline.owner), person(baseline.reviewer), baseline.description]))
      scope.updated = Math.max(scope.updated, updated)
    }
    const parent = project.parentId && visible.get(project.parentId)?.project.name
    index.push(searchable(project, {
      kind: 'project', target: { kind: 'project', project: project.id }, id: project.id,
      title: project.name, code: '', status: '', updated: scope.updated,
      detail: (parent ? parent + ' · ' : '') + issues + ' 个缺陷 · ' + plans.length + ' 个计划',
    }, []))
  }
  // Stable sorting keeps the activity itself ahead of its plan/project at the same time.
  return index.sort((a, b) => b.updated - a.updated)
}

/** @param {string} word */
function term(word) {
  const issue = /^(?:#|sib-?)(\d+)$/.exec(word)
  return {
    word, issueId: issue ? Number(issue[1]) : undefined,
    id: /^\d+$/.test(word) ? Number(word) : undefined,
    fuzzy: word.length > 1 && /^[\p{L}]+$/u.test(word),
  }
}

/** @param {string} name @param {string} word */
function inOrder(name, word) {
  let start = 0
  for (const letter of word) {
    const at = name.indexOf(letter, start)
    if (at < 0) return false
    start = at + letter.length
  }
  return true
}

/** @param {FinderItem} item @param {string} query @param {ReturnType<typeof term>[]} terms */
function rank(item, query, terms) {
  if (item.number === query) return item.kind === 'issue' ? 0 : 1
  let bestId = Infinity
  let quality = 7
  let fuzzyTitle = false
  for (const { word, issueId, id, fuzzy } of terms) {
    if (item.kind === 'issue' && item.id === (issueId ?? id)) bestId = 0
    else if (item.number === word) bestId = Math.min(bestId, 1)
    else if (issueId !== undefined) return -1
    else if (id === item.id) bestId = Math.min(bestId, 2)
    // A project/owner qualifier should not flatten exact and partial title matches into one tier.
    else if (item.name === word) quality = Math.min(quality, 4)
    else if (item.name.startsWith(word) || item.number.startsWith(word)) quality = Math.min(quality, 5)
    else if (item.name.includes(word) ||
      ((item.kind === 'case' || item.kind === 'library') && item.number.includes(word))) quality = Math.min(quality, 6)
    else if (!item.context.includes(word)) {
      if (!fuzzy || !inOrder(item.name, word)) return -1
      fuzzyTitle = true
    }
  }
  if (bestId !== Infinity) return bestId
  if (item.name === query) return 3
  return fuzzyTitle ? 8 : quality
}

/**
 * A single pass counts all types and orders just the chosen type in fixed relevance buckets.
 * No limit is applied before ranking.
 * @param {FinderItem[]} index @param {string} text @param {number} current
 * @param {Kind | 'all'} [filter]
 */
export function searchFinder(index, text, current, filter = 'all') {
  const query = normalize(text)
  const terms = query ? query.split(' ').map(term) : []
  /** @type {Record<Exclude<Kind, 'library'> | 'all', number> & { library?: number }} */
  const counts = { all: 0, issue: 0, project: 0, plan: 0, case: 0, baseline: 0 }
  /** @type {FinderItem[][]} */
  const buckets = []
  for (const item of index) {
    const score = query ? rank(item, query, terms) : 0
    if (score < 0) continue
    counts.all++
    counts[item.kind] = (counts[item.kind] ?? 0) + 1
    if (filter !== 'all' && filter !== item.kind) continue
    const bucket = score * 2 + Number(!!query && item.project !== current)
    const group = buckets[bucket] ??= []
    group.push(item)
  }
  return { counts, matches: buckets.flat() }
}
