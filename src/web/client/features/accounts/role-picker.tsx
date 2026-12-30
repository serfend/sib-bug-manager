import { useId } from 'react'
import { accessLevel, assignableRoles, roles } from '../../../../shared/permissions.mjs'

export const descriptions = {
  只读: '可查看缺陷和归档方案、下载附件、关注和标记已读。不能修改项目内容或验收。',
  协作: '可维护缺陷和测试计划、归档验证方案。仅可指派、验收和归并本人创建的缺陷，删除本人上传的附件。',
  验收: '拥有协作权限，还可指派、验收和归并授权项目中其他成员创建的缺陷。',
  管理: '可在全部项目中协作和验收，管理项目、成员、邀请及所有附件。管理员角色不可转授。',
}

export function Level({ role }: { role: string }) {
  const level = accessLevel(role)
  return <span className="access-level" data-level={level} title={descriptions[level]}>{level}</span>
}

export function AccessGuide() {
  return (
    <details className="access-guide">
      <summary>权限等级说明</summary>
      {Object.entries(descriptions).map(([level, description]) => {
        const names = roles.filter((role) => accessLevel(role) === level)
        return (
          <div key={level}>
            <Level role={names[0]} />
            <div>
              <strong>{names.join('、')}</strong> · {description}
            </div>
          </div>
        )
      })}
    </details>
  )
}

export function RolePicker({ label, role, disabled, onChange, collaboratorsOnly = false }: {
  label: string
  role: string
  disabled: boolean
  onChange: (role: string) => void
  collaboratorsOnly?: boolean
}) {
  const hint = useId()
  const choices = collaboratorsOnly ? assignableRoles.filter((r) => accessLevel(r) !== '只读') : assignableRoles
  return (
    <div className="field">
      <label>
        {label}
        <select disabled={disabled} value={role} aria-describedby={hint} onChange={(e) => onChange(e.target.value)}>
          {choices.map((r) => (
            <option key={r} value={r}>{r} · {accessLevel(r)}</option>
          ))}
        </select>
      </label>
      <p id={hint} className="access-hint" aria-live="polite">{descriptions[accessLevel(role)]}</p>
    </div>
  )
}
