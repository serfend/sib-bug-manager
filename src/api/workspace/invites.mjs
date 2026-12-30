import { assignableRoles, hasAccess, hasWorkspaceAccess } from '../../shared/permissions.mjs'
import { check } from './workspace-rules.mjs'

// Only an explicitly issued workspace invite has a NULL project. A missing
// invite or a missing project field must never grant workspace access.
export function inviteAccess(invite, member, registration) {
  check(invite && assignableRoles.includes(invite.role) &&
    (invite.project === null || Number.isSafeInteger(invite.project)), '邀请无效、已使用或已过期', 403)
  const workspace = invite.project === null
  if (member) {
    check(!invite.invitee && !invite.login, '该邀请已预设新用户资料，请注册新账号', 409)
    check(!(workspace ? hasWorkspaceAccess(member) : hasAccess(member, invite.project)),
      '当前账号已有访问权限，邀请未使用', 409)
    check(member.role === invite.role, '邀请角色与当前账号不一致，请联系管理员调整权限', 409)
  } else {
    check((!invite.invitee || invite.invitee === registration?.name) &&
      (!invite.login || invite.login === registration?.login), '姓名或登录账号与邀请预设不一致', 409)
  }
  return { workspace, projects: workspace ? [] : [...(member?.projects ?? []), invite.project] }
}

export function checkIdentityAvailable({ usedName, usedLogin, heldName, heldLogin }) {
  check(!usedName, '姓名已被使用，请更换姓名', 409, 'name')
  check(!usedLogin, '登录账号已被使用，请更换账号', 409, 'login')
  check(!heldName, '其他待接受邀请已预留此姓名', 409, 'name')
  check(!heldLogin, '其他待接受邀请已预留此登录账号', 409, 'login')
}
