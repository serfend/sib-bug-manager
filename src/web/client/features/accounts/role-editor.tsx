import { useState } from 'react'
import { GitFork, LockKeyhole, ShieldCheck, Trash2, UsersRound } from 'lucide-react'
import {
  effectivePermissions, permissionKeys, roleChain, roles, samePermissions,
} from '../../../../shared/permissions.mjs'
import type { RolePermissions } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp, type RoleDefinition } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { PermissionPicker } from './role-permission-picker'
import { request } from './session'
import './role-editor.css'

export type RoleDraft = { action: 'create'; base?: undefined } | { action: 'update' | 'delete'; base: RoleDefinition }

export function RoleEditor({ draft, close, saved }: {
  draft: RoleDraft; close: () => void; saved: (id: string) => void
}) {
  const { user, directory, roleCatalog, refresh, toast } = useApp()
  const { action, base } = draft
  const removing = action === 'delete'
  const admin = base?.id === roles[0]
  const count = directory.filter((m) => m.role === base?.id).length
  const child = base && roleCatalog.find((r) => r.parentId === base.id)
  const parents = roleCatalog.filter((r) => r.id !== roles[0] &&
    !roleChain(roleCatalog, r.id).some((item) => item.id === base?.id))
  const [name, setName] = useState(base?.name ?? '')
  const [description, describe] = useState(base?.description ?? '')
  const [parentId, setParent] = useState(base?.parentId ?? null)
  const [permissions, update] = useState<RolePermissions>(base?.permissions ?? {})
  const [error, report] = useState('')
  const [busy, run] = useSubmission()
  const inherited = parentId ? effectivePermissions(roleCatalog, parentId) : undefined
  const changed = parentId !== (base?.parentId ?? null) || !samePermissions(permissions, base?.permissions)
  const modified = name.trim() !== (base?.name ?? '') || description.trim() !== (base?.description ?? '') || changed
  const duplicate = roleCatalog.some((r) => r.id !== base?.id && r.name.toLowerCase() === name.trim().toLowerCase())
  const disabled = busy || (removing ? count > 0 || !!child : !name.trim() || !modified || duplicate)
  usePageGuard({ busy, modified })
  function dismiss() {
    if (canDiscard({ busy, modified })) close()
  }
  function inherit(id: string) {
    // Switching parents must not remove a child's explicit denials.
    if (id && !parentId) update({})
    if (!id) {
      const direct = { ...inherited, ...permissions }
      for (const key of permissionKeys) if (direct[key] === 'none') delete direct[key]
      update(direct)
    }
    setParent(id || null)
    report('')
  }
  function submit() {
    if (disabled) return
    return run(async () => {
      report('')
      try {
        const { id } = await request('admin/roles', {
          actor: user.id, action, id: base?.id, base, name: name.trim(), description: description.trim(), parentId, permissions,
        })
        await refresh()
        saved(id)
        toast(removing ? '角色已删除' : base ? '角色已更新' : '角色已新增')
      } catch (e) {
        report((e as Error).message)
      }
    })
  }
  return <Modal small={removing || admin} title={removing ? '删除角色' : <>
    <span className="role-editor-icon"><ShieldCheck size={20} /></span>{base ? '编辑角色' : '新增角色'}
  </>} close={dismiss}
    footer={<>
      {base && !removing && !admin && <span className="role-editor-impact" role="status">
        <UsersRound size={15} />{changed ? '权限变更将同步至 ' + count + ' 名成员、待接受邀请和下级角色' : count + ' 名角色成员'}
      </span>}
      <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
      <button form="role-editor" className={removing ? 'btn role-remove' : 'btn primary'} disabled={disabled}>
        {removing ? <><Trash2 size={15} />确认删除</> : '保存角色'}
      </button>
    </>}>
    <form id="role-editor" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      {removing ? child ? <p role="alert">「{child.name}」正在继承「{base.name}」，请先修改继承关系。</p> :
        count > 0 ? <p role="alert">「{base.name}」仍有 {count} 名成员，请先调整成员角色，再删除该角色。</p> :
        <p>确定删除角色「{base.name}」吗？删除后无法恢复。</p> :
        <fieldset disabled={busy}>
          <div className="role-editor-fields">
            <label className="field">角色名称<em aria-hidden> *</em>
              <input required maxLength={20} value={name} placeholder="请输入角色名称"
                onChange={(e) => { setName(e.target.value); report('') }} />
            </label>
            {!admin && <label className="field"><GitFork size={14} />继承角色
              <select value={parentId ?? ''} onChange={(e) => inherit(e.target.value)}>
                <option value="">不继承</option>
                {parents.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>}
            <label className="field">角色说明
              <textarea rows={1} maxLength={200} value={description} placeholder="选填，最多 200 个字符"
                onChange={(e) => describe(e.target.value)} />
            </label>
          </div>
          {duplicate && <p className="warning" role="alert">角色名称已存在</p>}
          {admin ? <div className="role-admin-note"><LockKeyhole size={15} />管理员拥有全部权限，不可转授或继承。</div> :
            <PermissionPicker inherited={inherited} permissions={permissions} update={update} />}
        </fieldset>}
      {error && <p className="warning" role="alert">{error}</p>}
    </form>
  </Modal>
}
