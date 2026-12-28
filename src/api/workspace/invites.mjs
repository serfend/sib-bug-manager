import { assignableRoles, hasAccess, hasWorkspaceAccess } from '../../shared/permissions.mjs'
import { check } from './workspace-rules.mjs'

// Only an explicitly issued workspace invite has a NULL project. A missing
// invite or a missing project field must never grant workspace access.
export function inviteAccess(invite, member) {
  check(invite && assignableRoles.includes(invite.role) &&
    (invite.project === null || Number.isSafeInteger(invite.project)), '邀请无效、已使用或已过期', 403)
  const workspace = invite.project === null
  if (member) {
    check(!(workspace ? hasWorkspaceAccess(member) : hasAccess(member, invite.project)),
      '当前账号已有访问权限，邀请未使用', 409)
    check(member.role === invite.role, '邀请角色与当前账号不一致，请联系管理员调整权限', 409)
  }
  return { workspace, projects: workspace ? [] : [...(member?.projects ?? []), invite.project] }
}
