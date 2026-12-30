// @ts-check
/** @import { CaseRun, LibraryFields, LibraryVersion, Member, Project, TestBaseline, TestCase, TestImport, TestPlan, TestPreview } from '../../shared/workspace-types.js' */
import { createHash } from 'node:crypto'
import { caseHistory, caseResults } from '../../shared/defect-fields.mjs'
import { canWriteTests, libraryAccess } from '../../shared/permissions.mjs'
import { versionsFor } from '../../shared/project-versions.mjs'
import { canImportBaseline, testDataLimit } from '../../shared/test-data.mjs'
import { priorities } from '../../shared/workspace.mjs'
import { freeze } from './test-baselines.mjs'
import { validatedFields } from './test-library.mjs'
import { planDetails, validateCaseText, validateSteps } from './test-plans.mjs'
import { check, valid } from './workspace-rules.mjs'

/** @param {unknown} data */
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')

/** @param {LibraryFields} fields */
function fingerprint({ code, title, module, precondition, notes, caseType, importance, automated, steps }) {
  return digest([code.toLowerCase(), title, module, precondition, notes, caseType, importance, automated,
    steps.map(step => [step.description, step.expected])])
}

/** @param {string} label @param {() => void} work */
function validate(label, work) {
  try {
    work()
  } catch (error) {
    if (error instanceof Error && 'status' in error && error.status === 400)
      check(false, label + '：' + error.message)
    throw error
  }
}

/** @param {TestCase} item @param {TestCase} raw @param {number} actor */
function importRuns(item, raw, actor) {
  check(raw.history === undefined || Array.isArray(raw.history), '执行历史无效')
  const history = caseHistory(raw)
  if (!history.length) {
    check(raw.result === 0 || raw.result === undefined, '缺少对应的执行记录')
    return
  }
  item.history = history.map(/** @returns {CaseRun} */ run => {
    check(run && Number.isInteger(run.result) && caseResults[run.result] &&
      Number.isSafeInteger(run.executed) && run.executed >= 0 && run.executed <= 8640000000000000 &&
      (run.note === undefined || (typeof run.note === 'string' && run.note.length <= 500)), '执行记录无效')
    const steps = validateSteps(item, run)
    return {
      result: run.result, executed: run.executed, executor: actor, imported: true,
      ...(run.legacy === true && { legacy: true }), ...(run.note && { note: run.note }),
      ...(item.source && { version: item.source.version }), ...(steps && { stepResults: steps }),
    }
  })
  const last = item.history.at(-1)
  check(last && last.result === raw.result, '当前结果与最后一次执行不一致')
  if (last.result) Object.assign(item, { result: last.result, executor: actor, executed: last.executed })
}

/** @param {TestBaseline} baseline @param {TestBaseline} source */
function importReferences(baseline, source) {
  const positions = new Map(source.items.map((item, i) => [item.id, i]))
  check(positions.size === source.items.length && source.items.every(item => Number.isSafeInteger(item.id) && item.id > 0),
    '冻结版本编号无效或重复')
  const references = new Map()
  // An imported opinion is never a local approval, even when IDs happen to match.
  for (const list of [source.references, source.decisions]) {
    if (list === undefined) continue
    check(Array.isArray(list) && list.length <= source.items.length, '评审记录无效')
    const seen = new Set()
    for (const decision of list) {
      const i = positions.get(decision?.sourceId)
      check(i !== undefined && !seen.has(i) && ['通过', '驳回'].includes(decision?.result) &&
        typeof decision.comment === 'string' && decision.comment.length <= 1000 &&
        (decision.result !== '驳回' || decision.comment.trim()), '评审意见或用例引用无效')
      seen.add(i)
      references.set(i, { sourceId: baseline.items[i].id, result: decision.result, comment: decision.comment })
    }
  }
  if (references.size) baseline.references = [...references.values()]
}

/** @param {LibraryFields} raw @param {Project} project @param {Member} actor */
function snapshot(raw, project, actor) {
  const fields = validatedFields({ ...raw, maintainer: actor.id }, project, [actor])
  check([fields.code, fields.title, fields.module].every(text => !text.includes('\0') && text.isWellFormed()),
    '用例编号、标题或模块含无效字符')
  const key = fingerprint(fields)
  // Different snapshots of the same code can coexist without moving a published head.
  const alternate = fields.code.slice(0, 31).replace(/[\uD800-\uDBFF]$/, '') + '-' + key.slice(0, 8)
  return { fields, key, alternate }
}

/**
 * Validate and collect only the heads needed for this file before the async adapter reads them.
 * @param {Member} actor @param {Project | undefined} project @param {TestImport} input
 */
export function prepareTestImport(actor, project, input) {
  const { data } = input
  check(project && project.id === input.project, '项目不存在或无权访问', 403)
  check(data?.format === 'sibtrack.test-data' && data.version === 1 &&
    ['library', 'plans', 'baselines'].includes(data.module), '不支持的测试数据格式或版本')
  check(data.module === 'library' || canWriteTests(actor, project.id), '无权维护项目测试数据', 403)
  check(data.module !== 'baselines' || canImportBaseline(actor, project), '导入基线需要计划、基线和用例库维护权限', 403)
  check(Array.isArray(data.items) && data.items.length > 0 && data.items.length <= testDataLimit,
    '文件为空或记录超过 ' + testDataLimit + ' 条')
  /** @type {Map<LibraryFields, ReturnType<typeof snapshot>>} */
  const sources = new Map()
  const codes = new Set()
  const labels = new Set()
  let count = 0
  const maintain = libraryAccess(actor, project) === 'maintain'
  /** @param {LibraryFields} source */
  function collect(source) {
    check(maintain, '导入库用例或冻结快照需要本库维护权限', 403)
    check(project && source && typeof source === 'object', '缺少库用例内容')
    const value = snapshot(source, project, actor)
    sources.set(source, value)
    codes.add(value.fields.code.toLowerCase())
    codes.add(value.alternate.toLowerCase())
  }
  /** @param {string} name @param {number} max */
  function unique(name, max) {
    check(valid(name, max) && !labels.has(name.trim()), '名称或编号无效，或在文件中重复')
    labels.add(name.trim())
  }
  if (data.module === 'library') data.items.forEach((row, i) => validate('第 ' + (i + 1) + ' 条', () => {
    collect(row)
    unique(row.code.toLowerCase(), 40)
  }))
  else if (data.module === 'plans') data.items.forEach((plan, i) => validate('计划 ' + (i + 1), () => {
    unique(plan?.name, 256)
    check(Array.isArray(plan.cases), '用例列表无效')
    count += plan.cases.length
    check(count <= testDataLimit, '用例总数超过 ' + testDataLimit + ' 条')
    const seen = new Set()
    plan.cases.forEach((item, j) => validate('用例 ' + (j + 1), () => {
      validateCaseText(item, !!item?.source)
      const code = item.code.trim().toLowerCase()
      check(!seen.has(code), '用例编号重复：' + item.code)
      seen.add(code)
      if (item.source !== undefined) {
        collect(item.source)
        check(item.code === item.source.code && item.title === item.source.title &&
          item.module === item.source.module, '计划用例与库快照不一致')
      }
    }))
  }))
  else data.items.forEach((row, i) => validate('基线 ' + (i + 1), () => {
    unique(row?.name, 128)
    check(valid(row.planName, 256) && Array.isArray(row.items) && row.items.length > 0 &&
      row.items.length <= 500, '来源计划无效或冻结用例不在 1 至 500 条范围内')
    count += row.items.length
    check(count <= testDataLimit, '用例总数超过 ' + testDataLimit + ' 条')
    const seen = new Set()
    row.items.forEach((item, j) => validate('用例 ' + (j + 1), () => {
      collect(item)
      const code = item.code.trim().toLowerCase()
      check(!seen.has(code), '冻结用例编号重复：' + item.code)
      seen.add(code)
    }))
  }))
  return { actor, project, data, codes: [...codes], sources }
}

/**
 * Build a delta on private arrays. Preview and commit exercise identical validation and mapping.
 * @param {ReturnType<typeof prepareTestImport>} prepared
 * @param {(code: string) => LibraryVersion | undefined} byCode
 * @param {string | undefined} revision @param {boolean} commit
 */
export function stageTestImport({ actor, project: original, data, sources }, byCode, revision, commit) {
  const time = Date.now()
  const plans = [...(original.testPlans ?? [])]
  const baselines = [...(original.baselines ?? [])]
  const project = { ...original, testPlans: plans, baselines }
  const existing = new Map(plans.map(plan => [plan.name, plan]))
  const frozen = new Set(baselines.map(row => row.name))
  let nextId = plans.reduce((max, plan) => Math.max(max, plan.id), 0)
  /** @type {TestPreview} */
  const summary = { revision: '', library: 0, plans: 0, baselines: 0, runs: 0, reused: 0, skipped: [], warnings: [] }
  /** @type {Map<string, LibraryVersion>} */
  const additions = new Map()
  /** @type {Map<string, LibraryVersion>} */
  const resolved = new Map()
  /** @param {LibraryFields} raw */
  function resolve(raw) {
    const entry = sources.get(raw)
    check(entry, '缺少用例快照')
    const { fields, key, alternate } = entry
    const cached = resolved.get(key)
    if (cached) return cached
    let code = fields.code
    let found = additions.get(code.toLowerCase()) ?? byCode(code)
    if (found && fingerprint(found) !== key) {
      code = alternate
      found = additions.get(code.toLowerCase()) ?? byCode(code)
      check(!found || fingerprint({ ...found, code: fields.code }) === key, '副本编号冲突：' + code)
      summary.warnings.push(fields.code + ' 内容不同，使用独立编号 ' + code)
    }
    if (!found) {
      const id = (project.libraryRev ?? 0) + 1
      project.libraryRev = id
      found = { ...fields, code, id, version: 1, author: actor.id, updated: time }
      additions.set(code.toLowerCase(), found)
    } else summary.reused++
    resolved.set(key, found)
    return found
  }
  /** @param {string} name @param {TestCase[]} cases @returns {TestPlan} */
  function addPlan(name, cases) {
    const plan = { id: ++nextId, name, rev: 1, cases }
    plans.push(plan)
    existing.set(name, plan)
    summary.planId ??= plan.id
    summary.plans++
    return plan
  }
  if (data.module === 'library') {
    for (const row of data.items) resolve(row)
  } else if (data.module === 'plans') {
    for (const row of data.items) validate(row.name, () => {
      const name = row.name.trim()
      if (existing.has(name)) return void summary.skipped.push(name)
      const seen = new Set()
      const plan = addPlan(name, [])
      if (row.details !== undefined) {
        check(row.details && typeof row.details === 'object', '计划属性无效')
        const target = versionsFor(project.versionCatalog).items.findIndex(v => !v.archived && v.name === row.targetVersionName)
        if (row.details.targetVersion != null && target < 0) summary.warnings.push(name + ' 的目标版本不可用，将取消关联')
        plan.details = planDetails({ getMembers: () => [actor] }, project,
          { ...row.details, owner: actor.id, targetVersion: target < 0 ? null : target }, false)
      }
      row.cases.forEach((item, index) => validate('用例 ' + (index + 1), () => {
        const source = item.source && resolve(item.source)
        const { code, title, module } = source ?? item
        const key = code.trim().toLowerCase()
        check(!seen.has(key), '用例编号重复：' + code)
        seen.add(key)
        check(item.priority == null || (Number.isInteger(item.priority) && priorities[item.priority]), '优先级无效')
        /** @type {TestCase} */
        const entry = { id: index + 1, code: code.trim(), title: title.trim(), module: module.trim(), result: 0,
          ...(source && { source }), ...(item.priority != null && { priority: item.priority }),
          ...(item.assignee != null && { assignee: actor.id }) }
        importRuns(entry, item, actor.id)
        summary.runs += entry.history?.length ?? 0
        plan.cases.push(entry)
      }))
    })
  } else {
    for (const row of data.items) validate(row.name, () => {
      const name = row.name.trim()
      if (frozen.has(name)) return void summary.skipped.push(name)
      const items = row.items.map(resolve)
      check(new Set(items.map(item => item.code.toLowerCase())).size === items.length, '冻结用例编号重复')
      let planName = row.planName.trim()
      let plan = existing.get(planName)
      if (plan && (items.length !== plan.cases.length || items.some((v, i) =>
        plan?.cases[i].source?.id !== v.id || plan.cases[i].source?.version !== v.version))) {
        planName = planName.slice(0, 120) + ' · ' + name
        check(!existing.has(planName), '来源计划名称冲突：' + planName)
        summary.warnings.push('来源计划内容不同，新建 ' + planName)
        plan = undefined
      }
      if (!plan) {
        plan = addPlan(planName, items.map((source, index) => ({
          id: index + 1, source, title: source.title, code: source.code, module: source.module,
          priority: source.importance, result: 0,
        })))
        plan.details = { category: '普通测试', owner: actor.id, startDate: '', dueDate: '',
          actualEnd: '', summary: '', state: '未开始' }
      }
      const id = freeze(project, { kind: 'baseline', action: 'freeze', name, description: row.description,
        project: project.id, actor: actor.id, reviewer: actor.id, planId: plan.id, rev: plan.rev }, [actor], actor.id, time)
      const baseline = baselines.at(-1)
      check(baseline)
      importReferences(baseline, row)
      summary.planId ??= plan.id
      summary.baselineId ??= id
      summary.baselines++
    })
  }
  summary.library = additions.size
  summary.revision = digest([actor.id, project.id, data, summary, [...resolved.values()].map(v => [v.id, v.version])])
  if (commit) {
    check(summary.revision === revision, '数据已变化，请重新预览后再导入', 409)
    check(summary.plans + summary.library + summary.baselines, '没有可新增的数据', 409)
  }
  return { project: { ...original, libraryRev: project.libraryRev,
    ...(summary.plans && { testPlans: plans }), ...(summary.baselines && { baselines }) },
    additions: [...additions.values()], summary }
}
