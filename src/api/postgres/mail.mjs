import { checkConfigWrite, recipientFor } from '../notifications/mail-storage.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { requireSession, teamWriter } from './team.mjs'

export function postgresMail(db) {
  const write = teamWriter(db)
  return {
    config: () => db.read(async (tx) => (await tx.one('SELECT mail FROM settings')).mail ?? undefined),
    saveConfig(session, revision, next) {
      return write(async (tx) => {
        const actor = await requireSession(tx, session)
        const founder = await tx.one('SELECT member FROM accounts ORDER BY member LIMIT 1')
        const current = await tx.one('SELECT mail FROM settings FOR UPDATE')
        checkConfigWrite(actor, founder?.member, current.mail, revision)
        await tx.query('UPDATE settings SET mail=$1', [next])
      }, { changed: false })
    },
    profile(session, change) {
      async function run(tx) {
        const actor = await requireSession(tx, session)
        // Lock the account even on the first code request, before the profile exists.
        if (change) await tx.query('SELECT member FROM accounts WHERE member=$1 FOR UPDATE', [actor.id])
        const row = await tx.one('SELECT data FROM mail_preferences WHERE member=$1' + (change ? ' FOR UPDATE' : ''), [actor.id])
        const value = row ? JSON.parse(row.data) : {}
        if (!change) return value
        const next = change(value)
        try {
          await tx.query(`INSERT INTO mail_preferences(member,data) VALUES ($1,$2)
            ON CONFLICT(member) DO UPDATE SET data=excluded.data`, [actor.id, JSON.stringify(next)])
        } catch (error) {
          check(error.constraint !== 'login_email', '此邮箱已用于其他账号的验证码登录', 409)
          throw error
        }
        return next
      }
      return change ? write(run, { changed: false }) : db.read(run)
    },
    recipient(id, project) {
      return db.read(async (tx) => {
        const member = await tx.one(`SELECT m.role, m.workspace, p.data,
          ARRAY(SELECT project FROM member_projects WHERE member=m.id AND project=$2) AS projects
          FROM members m JOIN accounts a ON a.member=m.id JOIN mail_preferences p ON p.member=m.id
          WHERE m.id=$1 AND NOT a.disabled`, [id, project])
        return recipientFor(member, project, member?.data)
      })
    },
  }
}
