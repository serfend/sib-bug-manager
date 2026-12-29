// @ts-check
/** @import { Member, TestCase } from '../../../../shared/workspace-types.js' */
import { caseHistory, caseResults } from '../../../../shared/defect-fields.mjs'

export const executionLabels = {
  code: '用例编号', title: '用例标题', module: '用例模块', version: '用例版本', assignee: '指派人',
  priority: '优先级', result: '执行结果', executor: '执行人', executed: '执行时间', defects: '关联缺陷',
  source: '用例来源', caseType: '用例类型', importance: '重要程度', automated: '执行方式',
  maintainer: '维护人', author: '版本发布人', updated: '版本发布时间', precondition: '前置条件',
  steps: '测试步骤', expected: '预期结果', actual: '实际结果', conclusions: '步骤结论',
  notes: '用例备注', note: '执行备注', history: '历史记录数',
}
/** @typedef {keyof typeof executionLabels} ExecutionKey */
export const executionKeys = /** @type {ExecutionKey[]} */ (Object.keys(executionLabels))
export const pinLimit = 5
/** @typedef {{ order: ExecutionKey[], pinned: ExecutionKey[] }} ExecutionLayout */
/** @type {ExecutionLayout} */
export const initialLayout = {
  order: ['code', 'title', 'module', 'version', 'assignee', 'priority', 'result', 'executor', 'executed', 'defects'],
  pinned: ['code'],
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

/** @param {TestCase[]} items */
export function executionModules(items) {
  const paths = /** @type {Set<string>} */ (new Set())
  for (const { module } of items) {
    if (!module) continue
    paths.add(module)
    for (let slash = module.indexOf('/'); slash !== -1; slash = module.indexOf('/', slash + 1)) {
      if (slash > 0) paths.add(module.slice(0, slash))
    }
  }
  return [...paths].sort(collator.compare)
}

/** @param {string} path @param {string} selected @param {boolean} children */
export function matchesModule(path, selected, children) {
  return !selected || path === selected || (children && path.startsWith(selected + '/'))
}

/** @param {Member[]} directory @param {Map<number, number>} counts */
export function executionData(directory, counts) {
  const names = new Map(directory.map((member) => [member.id, member.name]))
  /** @param {number | undefined | null} id */
  const member = (id) => id == null ? undefined : names.get(id) ?? '成员 #' + id

  /** @param {TestCase} item @param {ExecutionKey} key @returns {number | string | undefined} */
  function value(item, key) {
    const { source } = item
    switch (key) {
      case 'code': case 'title': case 'module': case 'executed': case 'result':
        return item[key] === '' ? undefined : item[key]
      case 'priority': return item.priority ?? undefined
      case 'assignee': case 'executor': return member(item[key])
      case 'defects': return counts.get(item.id) ?? 0
      case 'history': return caseHistory(item).length
      case 'source': return source ? '库用例' : '计划内用例'
      case 'version': case 'importance': case 'updated': return source?.[key]
      case 'notes': case 'caseType': case 'precondition': return source?.[key] || undefined
      case 'automated': return source && (source.automated ? '自动化' : '手动')
      case 'maintainer': case 'author': return member(source?.[key])
      case 'steps': case 'expected': {
        const field = key === 'steps' ? 'description' : 'expected'
        return source?.steps.map((step, i) => (i + 1) + '. ' + (step[field] || '未填写')).join('\n')
      }
      case 'actual': case 'conclusions': case 'note': {
        // A reset has its own history record, but no current execution evidence.
        const run = item.result ? caseHistory(item).at(-1) : undefined
        if (key === 'note') return run?.note || undefined
        return run?.stepResults?.map((step, i) =>
          (i + 1) + '. ' + (key === 'actual' ? step.actual || '未填写' : caseResults[step.result])).join('\n')
      }
    }
  }

  /** @param {TestCase[]} rows @param {ExecutionKey | ''} key @param {boolean} asc */
  function sort(rows, key, asc) {
    if (!key) return rows
    // Project once per row: sorting by evidence can involve up to fifty steps.
    return rows.map((item) => ({ item, cell: value(item, key) })).sort(({ cell: a }, { cell: b }) => {
      if (a === undefined || b === undefined) return Number(a === undefined) - Number(b === undefined)
      const diff = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b))
      return asc ? diff : -diff
    }).map(({ item }) => item)
  }
  return { value, sort }
}

/** @param {ExecutionKey} key */
export function executionWidth(key) {
  switch (key) {
    case 'title': return 256
    case 'module': case 'executed': case 'updated': return 182
    case 'precondition': case 'notes': case 'note': case 'steps': case 'expected': case 'actual':
    case 'conclusions': return 230
    default: return 126
  }
}

/** @param {ExecutionLayout} layout @param {number} width @param {number} checkWidth */
export function executionColumns({ order, pinned }, width, checkWidth) {
  const fixed = pinned.filter((key) => order.includes(key)).slice(0, pinLimit)
  const keys = [...fixed, ...order.filter((key) => !fixed.includes(key))]
  let offset = checkWidth
  return keys.map((key, i) => {
    const size = executionWidth(key)
    // On narrow screens leave room to see and operate the horizontally scrolling cells.
    const left = i < fixed.length && offset + size <= width - 136 ? offset : undefined
    offset += size
    return { key, size, left }
  })
}
