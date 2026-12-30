import { randomUUID } from 'node:crypto'
import { isAdmin, issueScope } from '../../shared/permissions.mjs'
import { availableTransfer, transferContacts, transferError } from '../../shared/transfer-presets.mjs'
import { adminMenus, isMenuKey, projectManagement, updateFavorites } from '../../shared/menu-favorites.mjs'
import { nameError, validSharedView } from '../../shared/view-schema.mjs'
import { check, hasAccess, isFoundingAdmin } from './workspace-rules.mjs'

// Zero member = project-wide definitions; zero project = account home, never a shared row.
export const viewsTable = `
  CREATE TABLE IF NOT EXISTS shared_views (
    project INTEGER NOT NULL CHECK (project >= 0),
    member INTEGER NOT NULL CHECK (member >= 0),
    rev INTEGER NOT NULL CHECK (rev > 0),
    payload TEXT NOT NULL,
    PRIMARY KEY (project, member),
    CHECK (project > 0 OR member > 0)
  );`

export function checkViewAccess(actor, request, project, founder) {
  check(actor && actor.id === request.actor, '登录身份已变化，请刷新页面', 401)
  if (request.project !== 0) {
    check(project && project.id === request.project && hasAccess(actor, project.id), '项目不存在或无权访问', 403)
  }
  if (request.scope === 'team') check(isAdmin(actor), '仅项目管理员可管理团队视图', 403)
  if (request.action === 'transfer') {
    check(project && request.scope === 'personal', '转接预设仅限个人项目偏好')
    check(issueScope(actor, 'assign', project.id) !== 'none', '无权设置转接预设', 403)
  }
  if (request.action === 'favorite' && request.selected && adminMenus.includes(request.key))
    check(request.key === projectManagement ? isFoundingAdmin(actor, founder) : isAdmin(actor), '无权收藏该菜单', 403)
}

export function checkRevision(ok) {
  check(ok, '偏好已在其他设备更新，请确认最新内容后重试', 409, 'VIEWS_CHANGED')
}

function only(input, fields) {
  const allowed = ['actor', 'project', 'scope', 'action', 'rev', ...fields]
  check(Object.keys(input).every((k) => allowed.includes(k)), '视图参数不正确')
}

// Project collaborators only see departments with an eligible manager. No account/profile data.
export function transferDepartments(actor, project, members, data) {
  if (!data || !project || issueScope(actor, 'assign', project.id) === 'none') return []
  const contacts = transferContacts(members, project.id)
  return JSON.parse(data).items.flatMap(({ name, managerId }) => contacts.has(managerId)
    ? [{ name, managerId }] : isAdmin(actor) ? [{ name }] : [])
}

function editTransfers(current, input, project, members) {
  const items = [...(current.transfers ?? [])]
  const { id, operation, fields, direction } = input
  const index = items.findIndex(item => item.id === id)
  if (operation !== 'save' || id !== undefined) check(index >= 0, '转接预设不存在', 404)
  if (operation === 'save') {
    only(input, ['operation', 'id', 'fields'])
    check(fields && !Array.isArray(fields) && typeof fields === 'object' && !Object.hasOwn(fields, 'id'))
    const item = { ...fields, id: id ?? current.rev + 1 }
    if (index < 0) items.push(item)
    else items[index] = item
  } else if (operation === 'move') {
    only(input, ['operation', 'id', 'direction'])
    check((direction === -1 || direction === 1) && items[index + direction], '无法继续移动')
    items.splice(index + direction, 0, ...items.splice(index, 1))
  } else {
    only(input, ['operation', 'id'])
    if (operation === 'remove') items.splice(index, 1)
    else {
      check(operation === 'toggle', '转接操作无效')
      items[index] = { ...items[index], enabled: !items[index].enabled }
    }
  }
  const error = transferError(items, project)
  check(!error, error)
  const target = items[index < 0 ? items.length - 1 : index]
  if (operation === 'save' || (operation === 'toggle' && target.enabled))
    check(availableTransfer(target, transferContacts(members, project.id)), '接收人需要当前项目的协作权限')
  return items
}

function editViews(current, input, project, members) {
  let { views, defaultId } = current
  const { action, id, name, view } = input
  const target = views.find((item) => item.id === id)
  if (action !== 'create' && !(action === 'default' && id === null)) {
    check(target, '视图不存在或无权访问', 404)
  }
  if (action === 'create' || action === 'rename') {
    check(typeof name === 'string' && name.length <= 128, '视图名称无效')
    const error = nameError(name, views, action === 'rename' ? id : undefined)
    check(!error, error)
  }
  if (action === 'create' || action === 'replace') {
    check(validSharedView(view, project), '筛选、查询、布局或所属计划无效，请检查当前视图')
    for (const user of [view.filters.owner, view.filters.reporter]) {
      check(!user || members.some((m) => m.id === user && hasAccess(m, project.id)),
        '筛选中的成员不在当前项目，请调整条件后再保存')
    }
  }
  switch (action) {
    case 'create':
      only(input, ['name', 'view'])
      check(views.length < 50, '此分组最多保存 50 个视图')
      views = [{ id: randomUUID(), name: name.trim(), view }, ...views]
      break
    case 'replace':
      only(input, ['id', 'view'])
      target.view = view
      break
    case 'rename':
      only(input, ['id', 'name'])
      target.name = name.trim()
      break
    case 'remove':
      only(input, ['id'])
      views = views.filter((item) => item !== target)
      if (defaultId === id) defaultId = null
      break
    case 'default':
      only(input, ['id'])
      check(!target || validSharedView(target.view, project), '默认视图无效')
      defaultId = id
      break
    default:
      check(false, '未知的视图操作')
  }
  return { views, defaultId }
}

export function viewResult(rows, input, project, members) {
  const { actor, project: projectId, scope, rev } = input
  function load(member, empty) {
    const row = rows.find((r) => r.member === member)
    return row ? { ...JSON.parse(row.payload), rev: row.rev } : { ...empty, rev: 0 }
  }
  const result = { actor, project: projectId }
  if (projectId === 0) result.home = load(actor, { home: 'issues' })
  else {
    result.personal = load(actor, { views: [], defaultId: null })
    if (!scope && input.transfers) {
      const { rev, transfers = [] } = result.personal
      return { result: { actor, project: projectId, personal: { rev, transfers } } }
    }
    result.team = load(0, { views: [], defaultId: null })
  }
  if (!scope) return { result }
  checkRevision(result[scope].rev === rev)
  let value
  if (scope === 'home') {
    let { home, favorites = [] } = result.home
    if (input.action === 'favorite') {
      only(input, ['key', 'selected'])
      check(isMenuKey(input.key) && typeof input.selected === 'boolean', '菜单收藏参数无效')
      favorites = updateFavorites(favorites, input)
    } else {
      only(input, ['home'])
      check(input.action === 'home' && ['today', 'issues'].includes(input.home), '首页选项无效')
      home = input.home
    }
    value = favorites.length ? { home, favorites } : { home }
  } else if (input.action === 'transfer') {
    const { views, defaultId } = result.personal
    value = { views, defaultId, transfers: editTransfers(result.personal, input, project, members) }
  } else {
    value = editViews(result[scope], input, project, members)
    if (result[scope].transfers) value.transfers = result[scope].transfers
  }
  result[scope] = { ...value, rev: rev + 1 }
  const write = { project: projectId, member: scope === 'team' ? 0 : actor, rev, payload: JSON.stringify(value) }
  return { result, write }
}
