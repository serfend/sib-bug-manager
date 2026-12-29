import { hasAccess, isAdmin } from '../../shared/permissions.mjs'
import { check } from '../workspace/workspace-rules.mjs'

// Private account data must never enter the member directory or the workspace change log.
export const mailPreferencesTable = `CREATE TABLE IF NOT EXISTS mail_preferences (
  member INTEGER PRIMARY KEY REFERENCES accounts(member), data TEXT NOT NULL
)`

export function checkConfigWrite(actor, founder, current, revision) {
  check(actor && isAdmin(actor) && actor.id === founder, '仅建队的超级管理员可配置系统邮箱', 403)
  check((current?.revision ?? 0) === revision, '系统邮箱配置已变更，请重新载入', 409)
}

export function recipientFor(member, project, data) {
  if (!member || !data || !hasAccess(member, project)) return
  const { preferences } = JSON.parse(data)
  if (preferences?.email && (preferences.assigned || preferences.mentioned || preferences.status)) return preferences
}
