import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  defaultRoles, effectivePermissions, permissionKeys, roleChain, roles, scopedPermission,
} from '../../shared/permissions.mjs'
import { check, valid } from './workspace-rules.mjs'

const validName = (name) => valid(name, 20) && name === name.trim() && !/[\p{Cc}\p{Cf}]/u.test(name)
const validDescription = (text) => typeof text === 'string' && text.length <= 200 && !text.includes('\0')
const admin = roles[0]
const validPermissions = (permissions) => permissions && typeof permissions === 'object' &&
  !Array.isArray(permissions) && Object.entries(permissions).every(([key, value]) =>
    permissionKeys.includes(key) && (value === 'none' || value === 'all' || (value === 'reported' && scopedPermission(key))))

// Old catalogs are upgraded on read and saved in the new format on the next role edit.
export function readRoleCatalog(data) {
  const catalog = JSON.parse(data)
  if (!Array.isArray(catalog)) throw Error('角色配置无效')
  return catalog.map((role) => {
    if (!Object.hasOwn(role, 'level')) return role
    const { id, name, description, level } = role
    const source = id === admin ? (level === '管理' ? 0 : -1) :
      level === '协作' ? 1 : level === '验收' ? 2 : level === '只读' ? 4 : -1
    if (source < 0) throw Error('原角色配置无效')
    return { id, name, description, parentId: null, permissions: { ...defaultRoles[source].permissions } }
  })
}

export function validRoleCatalog(catalog, members) {
  if (!Array.isArray(catalog) || catalog.length > 100 || catalog[0]?.id !== roles[0]) return false
  const ids = new Set()
  const names = new Set()
  for (const r of catalog) {
    if (!valid(r?.id, 36) || !validName(r.name) || !validDescription(r.description) || !validPermissions(r.permissions) ||
        (r.id === admin && (r.parentId !== null || !isDeepStrictEqual(r.permissions, defaultRoles[0].permissions))) ||
        ids.has(r.id) || names.has(r.name.toLowerCase())) return false
    ids.add(r.id)
    names.add(r.name.toLowerCase())
  }
  return members.every((m) => ids.has(m.role)) && catalog.every((r) => roleChain(catalog, r.id).length > 0)
}

// Resolve permissions at read time, never from a submitted member or a saved display name.
export function resolveRoles(members, catalog) {
  if (!catalog) return members
  const byId = new Map(catalog.map((role) => [role.id, role]))
  const resolved = new Map()
  for (const member of members) {
    const role = byId.get(member.role)
    if (!resolved.has(member.role)) resolved.set(member.role, effectivePermissions(catalog, member.role))
    member.rolePermissions = resolved.get(member.role)
    member.roleName = role?.name ?? '未知角色'
  }
  return members
}

// Called inside the same directory write as the member and pending invitation checks.
export function changeRole(catalog = defaultRoles, input, inUse, invited) {
  const { action, id, base, parentId = null, permissions, description = '' } = input
  const current = catalog.find((r) => r.id === id)
  check(['create', 'update', 'delete'].includes(action), '角色操作无效')
  if (action !== 'create') {
    check(current, '角色已删除，请刷新后重试', 409)
    check(isDeepStrictEqual(base, current),
      '角色已变更，请重新打开后再编辑', 409)
  }
  if (action === 'delete') {
    check(id !== admin, '不能删除管理员角色', 403)
    const child = catalog.find((r) => r.parentId === id)
    check(!child, '「' + child?.name + '」正在继承该角色，请先修改继承关系', 409)
    check(!inUse, '该角色仍有成员，请先调整成员角色', 409)
    check(!invited, '该角色有待接受的邀请，请先撤销邀请或等待过期', 409)
    return { catalog: catalog.filter((r) => r.id !== id), id }
  }
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  check(validName(name), '请输入 1 至 20 个字符的角色名称')
  check(validDescription(description), '角色说明不能超过 200 个字符')
  const key = action === 'create' ? randomUUID() : id
  check(!Object.hasOwn(input, 'level') && validPermissions(permissions), '角色权限配置无效')
  check(key !== admin || (parentId === null && isDeepStrictEqual(permissions, defaultRoles[0].permissions)),
    '管理员权限固定且不可转授', 403)
  if (parentId !== null) {
    check(parentId !== admin, '不可继承管理员角色', 403)
    const ancestors = roleChain(catalog, parentId)
    check(ancestors.length, '继承的角色不存在，请重新选择', 409)
    check(!ancestors.some((r) => r.id === key), '角色不可继承自身或形成循环继承')
  }
  check(!catalog.some((r) => r.id !== key && r.name.toLowerCase() === name.toLowerCase()),
    '角色名称已存在', 409)
  const role = { id: key, name, parentId, permissions, description: description.trim() }
  if (action === 'create') {
    check(catalog.length < 100, '角色数量已达上限', 409)
    return { catalog: [...catalog, role], id: key }
  }
  return { catalog: catalog.map((r) => r.id === id ? role : r), id }
}
