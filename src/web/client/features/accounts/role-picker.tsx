import { useId } from 'react'
import { canWriteArea, effectivePermissions, issueActions, roles } from '../../../../shared/permissions.mjs'
import type { RolePermission, RolePermissions } from '../../../../shared/workspace-types'
import { useApp, type RoleDefinition } from '../../core/workspace'

export const permissionLabels = {
  ...issueActions,
  testPlan: ['测试计划维护', '维护计划、测试用例与执行记录'],
  baseline: ['基线评审', '冻结基线、评审和完成评审'],
  testLibrary: ['用例库维护', '维护用例库及版本，仍需具备对应库的维护权限'],
  chat: ['发送消息', '发起会话、管理群成员和发送项目消息'],
}

export function roleChoices(catalog: RoleDefinition[], forOwner: boolean) {
  return catalog.filter((r) => r.id !== roles[0] && (!forOwner ||
    canWriteArea({ role: r.id, rolePermissions: effectivePermissions(catalog, r.id) }, 'issues')))
}

export function permissionSummary(permissions: RolePermissions) {
  const enabled = (Object.keys(permissions) as RolePermission[]).filter((key) => permissions[key] !== 'none')
  if (!enabled.length) return '仅可查看、关注和下载附件'
  return enabled.map((key) => permissionLabels[key][0] +
    (permissions[key] === 'reported' ? '（仅本人创建）' : '')).join('、')
}

export function RolePicker({ label, role, disabled, onChange, collaboratorsOnly = false }: {
  label: string
  role: string
  disabled: boolean
  onChange: (role: string) => void
  collaboratorsOnly?: boolean
}) {
  const hint = useId()
  const { roleCatalog } = useApp()
  const choices = roleChoices(roleCatalog, collaboratorsOnly)
  const current = choices.find((r) => r.id === role)
  const permissions = effectivePermissions(roleCatalog, role)
  const count = Object.keys(permissions).length
  return (
    <div className="field">
      <label>
        {label}
        <select disabled={disabled || !choices.length} value={current?.id ?? ''} aria-describedby={hint} onChange={(e) => onChange(e.target.value)}>
          {!current && <option value="" disabled>{choices.length ? '请选择角色' : '暂无可用角色'}</option>}
          {choices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      {current && (count > 0 ? <details className="role-grants" key={role}>
        <summary id={hint}>已授权 {count} 项操作</summary>
        <p>{permissionSummary(permissions)}</p>
      </details> : <p className="access-hint" id={hint}>{permissionSummary(permissions)}</p>)}
    </div>
  )
}
