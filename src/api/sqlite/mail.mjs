import { checkConfigWrite, mailPreferencesTable, recipientFor } from '../notifications/mail-storage.mjs'
import { check } from '../workspace/workspace-rules.mjs'

export function sqliteMail({ db, getMembers, transaction, set }, accounts) {
  db.exec(mailPreferencesTable)
  const configRow = db.prepare("SELECT data FROM workspace WHERE key='mail'")
  const profile = db.prepare('SELECT data FROM mail_preferences WHERE member=?')
  const save = db.prepare(`INSERT INTO mail_preferences(member,data) VALUES (?,?)
    ON CONFLICT(member) DO UPDATE SET data=excluded.data`)
  const active = db.prepare(`SELECT p.data FROM mail_preferences p
    JOIN accounts a ON a.member=p.member WHERE p.member=? AND a.disabled=0`)
  function config() {
    const row = configRow.get()
    if (row) return JSON.parse(row.data)
  }
  return {
    config,
    saveConfig(session, revision, next) {
      transaction(() => {
        checkConfigWrite(accounts.currentSession(session), accounts.founder(), config(), revision)
        set('mail', next)
      })
    },
    profile(session, change) {
      return transaction(() => {
        const actor = accounts.currentSession(session)
        check(actor, '登录已失效，请重新登录', 401)
        const row = profile.get(actor.id)
        const value = row ? JSON.parse(row.data) : {}
        if (!change) return value
        const next = change(value)
        save.run(actor.id, JSON.stringify(next))
        return next
      })
    },
    recipient(id, project) {
      return transaction(() => {
        const row = active.get(id)
        if (row) return recipientFor(getMembers().find((m) => m.id === id), project, row.data)
      })
    },
  }
}
