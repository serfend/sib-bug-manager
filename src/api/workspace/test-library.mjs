// @ts-check
/** @import { LibraryFields, LibraryQuery, Member, Project } from '../../shared/workspace-types.js' */
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
import { caseTypes } from '../../shared/defect-fields.mjs'
import { libraryAccess } from '../../shared/permissions.mjs'
import { priorities } from '../../shared/workspace.mjs'
import { check, valid } from './workspace-rules.mjs'
import { requireLibrary, setLibraryAccess } from './library-access.mjs'

/** @param {unknown} n */
const positive = (n) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0

/** @param {unknown} value @param {number} max */
function optionalText(value, max) {
  check(typeof value === 'string' && value.length <= max, '文本无效或超长')
  return value.trim()
}

/** @param {unknown} value */
function modulePath(value) {
  const text = optionalText(value, 128)
  if (!text) return ''
  const segments = text.split('/').map((s) => s.trim())
  check(segments.every(Boolean), '模块路径不能包含空层级')
  return segments.join('/')
}

/** @param {unknown} value */
function queryId(value) {
  check(typeof value === 'string' && /^[1-9]\d*$/.test(value) && positive(Number(value)), '无效的查询编号')
  return Number(value)
}

/** @param {Record<string, unknown>} params @returns {LibraryQuery} */
export function libraryQuery(params) {
  const page = params.page === undefined ? 1 : queryId(params.page)
  const size = params.size === undefined ? 20 : queryId(params.size)
  check([20, 50, 100].includes(size) && page <= 1000000, '无效的分页参数')
  check(params.children === undefined || params.children === '0' || params.children === '1')
  return {
    project: queryId(params.project), page, size,
    ...(params.revision !== undefined && { revision: params.revision === '0' ? 0 : queryId(params.revision) }),
    ...(params.id !== undefined && { id: queryId(params.id) }),
    q: optionalText(params.q ?? '', 256), module: modulePath(params.module ?? ''),
    children: params.children === '1',
  }
}

/** @param {Record<string, unknown>} params */
export function librarySearchQuery(params) {
  return {
    q: optionalText(params.q, 160),
    page: params.page === undefined ? 1 : queryId(params.page),
    ...(params.current !== undefined && { current: queryId(params.current) }),
  }
}

/** @param {LibraryFields} fields @param {Project} project @param {Member[]} members */
export function validatedFields(fields, project, members) {
  check(fields && valid(fields.code, 40) && valid(fields.title, 256), '请填写有效的用例编号和标题')
  check(caseTypes.includes(fields.caseType) && typeof fields.automated === 'boolean', '用例类型无效')
  check(Number.isInteger(fields.importance) && priorities[fields.importance], '重要程度无效')
  const member = members.find((m) => m.id === fields.maintainer)
  check(member && libraryAccess(member, project) === 'maintain', '维护人须有本库维护权限')
  check(Array.isArray(fields.steps) && fields.steps.length > 0 && fields.steps.length <= 50, '请填写 1 至 50 个步骤')
  const steps = fields.steps.map((step) => {
    check(step && valid(step.description, 1000), '步骤描述不能为空或超过 1000 字')
    return { description: step.description.trim(), expected: optionalText(step.expected, 1000) }
  })
  return {
    code: fields.code.trim(), title: fields.title.trim(), module: modulePath(fields.module),
    precondition: optionalText(fields.precondition, 2000), notes: optionalText(fields.notes, 2000),
    maintainer: member.id, importance: fields.importance, automated: fields.automated,
    caseType: fields.caseType, steps,
  }
}

/**
 * The transaction binds the library reader and writer to input.project.
 * @param {WorkspaceWriter} repository
 * @param {Extract<Mutation, { kind: 'testLibrary' }>} input
 * @param {Member} actor
 * @param {number} time
 */
export function updateLibrary(repository, input, actor, time) {
  const projects = repository.getProjects()
  const project = projects.find((p) => p.id === input.project)
  check(project, '用例库不存在或无权访问', 403)
  requireLibrary(actor, project, input)
  if (input.action === 'access') {
    const revision = setLibraryAccess(project, repository.getMembers(), input)
    repository.saveProjects(projects)
    return revision
  }
  const { library } = repository
  check(library, '用例库存储不可用', 503)
  if (input.action === 'save') {
    const fields = validatedFields(input.fields, project, repository.getMembers())
    const revision = (project.libraryRev ?? 0) + 1
    if (input.id === undefined) {
      check(input.version === undefined && !library.byCode(fields.code), '用例编号已存在或版本无效')
    } else {
      check(positive(input.id) && positive(input.version), '用例编号或版本无效')
      const latest = library.latest(input.id)
      check(latest, '用例不存在', 404)
      check(latest.version === input.version, '用例已更新，请核对最新版本', 409)
      check(fields.code === latest.code, '创建后不可修改用例编号')
    }
    const id = input.id ?? revision
    library.append({ ...fields, id, version: (input.version ?? 0) + 1, author: actor.id, updated: time })
    project.libraryRev = revision
    repository.saveProjects(projects)
    return id
  }

  check(input.action === 'plan' && Array.isArray(input.items) && input.items.length > 0 &&
    input.items.length <= 100, '每次可规划 1 至 100 条用例')
  const plan = project.testPlans?.find((p) => p.id === input.planId)
  check(plan, '测试计划不存在', 404)
  check(input.rev === plan.rev, '测试计划已更新，请核对后重试', 409)
  const index = new Map(plan.cases.map((c) => [c.code.toLowerCase(), c]))
  const seen = new Set()
  // Resolve every snapshot from the server and reject the entire selection on any conflict.
  const changes = input.items.map((ref) => {
    check(ref && positive(ref.id) && positive(ref.version) && !seen.has(ref.id), '用例引用无效或重复')
    seen.add(ref.id)
    const source = library.latest(ref.id)
    check(source && source.version === ref.version, '用例不存在或版本已更新，请刷新用例库', 409)
    const { code, title, module } = source
    const existing = index.get(code.toLowerCase())
    if (existing) {
      check(existing.source?.id === source.id, '计划中已有同编号用例')
      check(existing.source.version < source.version, '此版本已在计划中')
      check(!existing.result && !existing.history?.length, '已执行用例不能替换版本，请在新计划中复测')
    }
    return { existing, snapshot: { source, code, title, module } }
  })
  let nextId = plan.cases.reduce((max, item) => Math.max(max, item.id), 0)
  for (const { existing, snapshot } of changes) {
    if (existing) Object.assign(existing, snapshot)
    else plan.cases.push({ ...snapshot, id: ++nextId, result: 0 })
  }
  plan.rev++
  repository.saveProjects(projects)
  return plan.id
}
