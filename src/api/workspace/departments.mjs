import { projectTree } from '../../shared/project-tree.mjs'
import { profileError, profileFields } from '../../shared/user-profile.mjs'
import { check } from './workspace-rules.mjs'

const maxDepartments = 500
const validName = (name) => !!name && !profileError('department', name) &&
  name === name.trim() && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name)
const validDescription = (text) => typeof text === 'string' && text.length <= 200 && !text.includes('\0')
const emptyProfile = Object.fromEntries(Object.keys(profileFields).map(key => [key, '']))

// An official department now grants access to posts. A profile edit cannot
// grant membership, but existing free-text departments remain editable.
export function checkProfileDepartment(catalog, current, next) {
  if (!catalog || current?.toLowerCase() === next.toLowerCase()) return
  check(!JSON.parse(catalog).items.some(item => item.name.toLowerCase() === next.toLowerCase()),
    '加入正式部门需由管理员在部门管理中调整', 403)
}

export function validDepartmentCatalog(catalog, members) {
  if (!Number.isSafeInteger(catalog?.rev) || catalog.rev < 0 ||
      !Array.isArray(catalog.items) || catalog.items.length > maxDepartments) return false
  const ids = new Set()
  const names = new Set()
  for (const item of catalog.items) {
    if (!Number.isSafeInteger(item?.id) || item.id <= 0 || item.id > catalog.rev || ids.has(item.id) ||
        !validName(item.name) || names.has(item.name.toLowerCase()) || !validDescription(item.description) ||
        (item.managerId !== undefined && !members.some(m => m.id === item.managerId))) return false
    ids.add(item.id)
    names.add(item.name.toLowerCase())
  }
  return projectTree(catalog.items).length === catalog.items.length
}

// Never include the full private profile in directory responses or workspace sync.
export function departmentDirectory(catalog, rows) {
  return {
    ...catalog,
    accounts: rows.map(({ id, login, disabled, profile }) => ({
      id, login, disabled: !!disabled, rev: profile?.rev ?? 0,
      department: profile?.department ?? '', position: profile?.position ?? '',
    })),
  }
}

// The profile remains the single source of membership, including older free-text
// departments. Catalog writes and all affected profile revisions commit together.
export function changeDepartment(catalog, rows, input) {
  const { action, id } = input
  check(input.rev === catalog.rev, '部门信息已变更，请刷新后重试', 409)
  const rev = catalog.rev + 1
  const items = [...catalog.items]
  const current = items.find(item => item.id === id)
  const changed = []
  function assign(row, department) {
    if ((row.profile?.department ?? '') === department) return
    row.profile = {
      ...(row.profile ?? emptyProfile), department, rev: (row.profile?.rev ?? 0) + 1, updated: Date.now(),
    }
    changed.push(row)
  }
  if (action === 'assign') {
    check(id === 0 || current, '请选择有效的目标部门')
    const { members } = input
    check(Array.isArray(members) && members.length && members.length <= rows.length, '请选择要调整的成员')
    const accounts = new Map(rows.map(row => [row.id, row]))
    for (const member of members) {
      const row = accounts.get(member?.id)
      check(row, '成员不存在或重复')
      check(member.rev === (row.profile?.rev ?? 0), '成员资料已变更，请刷新后重试', 409)
      assign(row, current?.name ?? '')
      accounts.delete(row.id)
    }
  } else if (action === 'delete') {
    check(current, '部门不存在', 404)
    check(!items.some(item => item.parentId === id), '请先移走下级部门', 409)
    check(!rows.some(row => row.profile?.department.toLowerCase() === current.name.toLowerCase()),
      '请先移出部门成员', 409)
    items.splice(items.indexOf(current), 1)
  } else {
    check(action === 'create' || action === 'update', '部门操作无效')
    const creating = action === 'create'
    check(creating || current, '部门不存在', 404)
    check(!creating || items.length < maxDepartments, '部门数量已达上限', 409)
    const { parentId, managerId, description = '' } = input
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    check(validName(name), '请输入 1 至 40 个字符的部门名称')
    check(validDescription(description), '部门说明不能超过 200 个字符')
    check(!items.some(item => (creating || item !== current) && item.name.toLowerCase() === name.toLowerCase()),
      '部门名称已存在', 409)
    check(managerId === undefined || rows.some(row => row.id === managerId &&
      (!row.disabled || (!creating && current.managerId === managerId))), '请选择有效的负责人')
    const item = { id: creating ? rev : id, name, parentId, managerId, description: description.trim() }
    if (creating) items.push(item)
    else items[items.indexOf(current)] = item
    check(projectTree(items).length === items.length, '上级部门无效，不能选择本部门或其下级部门')
    if (!creating && current.name !== name) {
      for (const row of rows) {
        if (row.profile?.department.toLowerCase() === current.name.toLowerCase()) assign(row, name)
      }
    }
  }
  const next = { rev, items }
  return { catalog: next, changed, result: { ...departmentDirectory(next, rows), id: action === 'create' ? rev : id } }
}
