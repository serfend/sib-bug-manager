// @ts-check
/** @import { Member, ProductModelProfile } from '../../shared/workspace-types.js' */
/** @import { Mutation, WorkspaceWriter } from './repository.js' */
import { isAdmin } from '../../shared/permissions.mjs'
import {
  builtInModels, hasModelName, modelIconSize, modelProfile, modelProfileError, productModelError, productModelsFor, productModelText,
} from '../../shared/product-model.mjs'
import { validPngIcon } from '../attachments/attachment-validation.mjs'
import { check } from './workspace-rules.mjs'

/** @param {ProductModelProfile} profile */
export function storedProfileError(profile) {
  const error = modelProfileError(profile)
  if (error) return error
  const { icon } = profile
  return icon && typeof icon === 'object' && !validPngIcon(icon.png, modelIconSize) ? '型号图标无效或已损坏' : ''
}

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
  const models = [...(project.productModels ?? [])]
  const profiles = { ...project.productModelProfiles }
  const adding = input.kind === 'addProductModel'
  const previous = adding ? '' : input.previous
  const current = modelProfile(project, previous)
  const builtIn = builtInModels.includes(previous)
  const index = adding ? models.length : models.indexOf(previous)
  const conflict = '产品型号已变更，请刷新后重试'
  if (!adding) {
    check(['edit', 'rename', 'remove'].includes(input.action), '型号操作无效')
    check(!builtIn || (input.action === 'edit' && input.name === previous), '内置型号不可重命名或移除', 403)
    check(builtIn || index !== -1, conflict, 409)
    delete profiles[previous]
  }
  // Names are snapshots on issues and archived plans; only change future choices.
  if (!adding && input.action === 'remove') {
    check(input.rev === undefined || input.rev === current.rev, conflict, 409)
    models.splice(index, 1)
    project.productModelProfiles = profiles
  } else {
    const error = productModelError(input.name)
    check(!error, error)
    const model = productModelText(input.name)
    check(model, '请填写产品型号')
    const sameNameEdit = !adding && input.action === 'edit' && model === previous
    check(sameNameEdit || (model !== previous && !hasModelName(productModelsFor(project), model, previous)),
      '此产品型号已存在，请从目录中选择', 409)
    if (!builtIn) models[index] = model
    // Older clients send only a name when adding or renaming a model.
    let profile = current
    if (adding && input.profile !== undefined) profile = input.profile
    if (!adding && input.action === 'edit') profile = input.profile
    const profileError = storedProfileError(profile)
    check(!profileError, profileError)
    check(profile.rev === current.rev, conflict, 409)
    const { alias, icon, tags, enabled, hidden, description } = profile
    // Model names are arbitrary strings, including object prototype property names.
    project.productModelProfiles = { ...profiles, [model]: {
      rev: current.rev + 1, alias, icon, tags, enabled, hidden, description: description.trim(),
    } }
  }
  if (!builtIn) project.productModels = models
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
