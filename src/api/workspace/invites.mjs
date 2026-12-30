import { assignable, hasAccess, hasWorkspaceAccess } from '../../shared/permissions.mjs'
import { check } from './workspace-rules.mjs'

// Resolve the entire batch against the same account directory as User Management, inside the write.
export function projectInvitees(project, ids, members, accounts, catalog) {
  const directory = new Map(members.map((m) => [m.id, m]))
  const enabled = new Set(accounts.filter((a) => !a.disabled).map((a) => a.id))
  return ids.map((id) => {
    const member = directory.get(id)
    check(member && enabled.has(id) && assignable(member.role, catalog) && !hasAccess(member, project),
      '部分用户已加入项目或账号不可用，本次未添加任何成员。请重新确认名单。', 409, 'PROJECT_MEMBERS_CHANGED')
    return member
  })
}

// Only an explicitly issued workspace invite has a NULL project. A missing
// invite or a missing project field must never grant workspace access.
export function inviteAccess(invite, member, registration, catalog) {
  check(invite && assignable(invite.role, catalog) &&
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
