// @ts-check
/** @import { Member } from '../../shared/workspace-types.js' */
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
import { isAdmin } from '../../shared/permissions.mjs'
import { builtInModels, hasModelName, productModelError, productModelsFor, productModelText } from '../../shared/product-model.mjs'
import { check } from './workspace-rules.mjs'

/** @param {Pick<WorkspaceWriter, 'getFounder'>} repository @param {Member} user */
export function canAddProductModel(repository, user) {
  return isAdmin(user) && user.id === repository.getFounder?.()
}

/**
 * @param {WorkspaceWriter} repository
 * @param {Extract<Mutation, { kind: 'addProductModel' | 'manageProductModel' }>} input
 * @param {Member} user
 */
export function updateProductModel(repository, input, user) {
  check(canAddProductModel(repository, user), input.kind === 'addProductModel'
    ? '仅建队的超级管理员可新增产品型号' : '仅建队的超级管理员可管理产品型号', 403)
  const projects = repository.getProjects()
  const project = projects.find((p) => p.id === input.project)
  check(project, '项目不存在', 404)
  const models = project.productModels ?? []
  let index = models.length
  if (input.kind === 'manageProductModel') {
    check(input.action === 'rename' || input.action === 'remove', '型号操作无效')
    check(!builtInModels.includes(input.previous), '内置型号不可修改或移除', 403)
    index = models.indexOf(input.previous)
    check(index !== -1, '产品型号已变更，请刷新后重试', 409)
  }
  // Names are snapshots on issues and archived plans; only change future choices.
  if (input.kind === 'manageProductModel' && input.action === 'remove') {
    models.splice(index, 1)
  } else {
    const error = productModelError(input.name)
    check(!error, error)
    const model = productModelText(input.name)
    check(model, '请填写产品型号')
    check(model !== models[index] && !hasModelName(productModelsFor(project), model, models[index]),
      '此产品型号已存在，请从目录中选择', 409)
    models[index] = model
  }
  project.productModels = models
  repository.saveProjects(projects)
}

/**
 * One-time upgrade only: keep distinct, valid legacy names, never rewrite issue history.
 * @param {Map<number, Set<string>>} catalogs
 * @param {number} project
 * @param {string} extra
 */
export function collectLegacyModel(catalogs, project, extra) {
  const value = JSON.parse(extra)?.productModel
  const model = productModelText(value)
  if (!model || productModelError(value)) return
  const models = catalogs.get(project) ?? new Set()
  models.add(model)
  catalogs.set(project, models)
}
