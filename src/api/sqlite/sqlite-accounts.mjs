import { randomBytes } from 'node:crypto'
import { roles } from '../../shared/workspace.mjs'
import { check } from '../workspace/workspace-rules.mjs'

// All callbacks passed to the SQLite transaction must finish synchronously.
export function sqliteAccounts({ db, getMembers, transaction, get, set, snapshot }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      member INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, member INTEGER NOT NULL REFERENCES accounts(member), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites (
      id INTEGER PRIMARY KEY, digest TEXT UNIQUE NOT NULL, project INTEGER NOT NULL, role TEXT NOT NULL,
      expires INTEGER NOT NULL
    );
  `)
  if (!db.prepare("SELECT 1 FROM workspace WHERE key='cookieId'").get()) {
    set('cookieId', randomBytes(9).toString('base64url'))
  }
  const maxInviteId = db.prepare('SELECT coalesce(max(id),0) AS id FROM invites')
  // Remember legacy IDs before the highest invite can be revoked or accepted.
  transaction(() => {
    const { id } = maxInviteId.get()
    if (!db.prepare("SELECT 1 FROM workspace WHERE key='lastInviteId'").get() || get('lastInviteId') < id) {
      set('lastInviteId', id)
    }
  })
  const initialized = () => !!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()
  const invite = (digest) => db.prepare('SELECT * FROM invites WHERE digest=? AND expires>?').get(digest, Date.now())
  function current(digest) {
    const session = db.prepare('SELECT member FROM sessions WHERE digest=? AND expires>?').get(digest, Date.now())
    if (session) return getMembers().find((m) => m.id === session.member)
  }
  function replaceSession(id, { previous, digest, expires }) {
    db.prepare('DELETE FROM sessions WHERE expires<=? OR digest=?').run(Date.now(), previous)
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest, id, expires)
  }
  return {
    cookieId: get('cookieId'),
    initialized, invite, current,
    byLogin: (login) => db.prepare('SELECT * FROM accounts WHERE login=?').get(login),
    byMember: (id) => db.prepare('SELECT * FROM accounts WHERE member=?').get(id),
    register({ first, code, name, project, login, salt, hash }, session) {
      return transaction(() => {
        if (first) check(!initialized(), '团队已初始化，请登录', 409)
        const row = first ? null : invite(code)
        check(first || row, '邀请无效、已使用或已过期', 403)
        const members = getMembers()
        check(
          !members.some((m) => m.name === name) && !db.prepare('SELECT 1 FROM accounts WHERE login=?').get(login),
          '姓名或账号已使用',
          409,
        )
        const id = 100001 + members.length
        set('members', [
          ...members,
          { id, name, role: row?.role ?? roles[0], projects: row ? [row.project] : [] },
        ])
        if (first && project) set('projects', [{ id: 1, name: project }])
        if (row) db.prepare('DELETE FROM invites WHERE id=?').run(row.id)
        db.prepare('INSERT INTO accounts VALUES (?,?,?,?)').run(id, login, salt, hash)
        replaceSession(id, session)
        return id
      })
    },
    login({ member, salt }, session) {
      transaction(() => {
        check(db.prepare('SELECT 1 FROM accounts WHERE member=? AND salt=?').get(member, salt),
          '密码已更新，请重新登录', 401)
        replaceSession(member, session)
      })
    },
    logout(digest) {
      db.prepare('DELETE FROM sessions WHERE digest=?').run(digest)
    },
    password(id, salt, hash, session) {
      transaction(() => {
        check(current(session.previous)?.id === id, '登录已失效，请重新登录', 401)
        db.prepare('UPDATE accounts SET salt=?,hash=? WHERE member=?').run(salt, hash, id)
        db.prepare('DELETE FROM sessions WHERE member=?').run(id)
        replaceSession(id, session)
      })
    },
    invites() {
      return db.prepare('SELECT id,project,role,expires FROM invites WHERE expires>? ORDER BY expires DESC').all(Date.now())
    },
    createInvite(_digest, { code, project, role, expires }) {
      return transaction(() => {
        check(get('projects').some((p) => p.id === project))
        const id = Math.max(0, get('lastInviteId'), maxInviteId.get().id) + 1
        check(Number.isInteger(id) && id <= 2_147_483_647, '邀请编号已用尽', 409)
        db.prepare('DELETE FROM invites WHERE expires<=?').run(Date.now())
        db.prepare('INSERT INTO invites(id,digest,project,role,expires) VALUES (?,?,?,?,?)')
          .run(id, code, project, role, expires)
        set('lastInviteId', id)
        return id
      })
    },
    revoke(_digest, id) {
      db.prepare('DELETE FROM invites WHERE id=?').run(id)
    },
    changeMember(_digest, change) {
      transaction(() => {
        const members = getMembers()
        const { id, role, projects } = change(members, get('projects'))
        const openIssue = snapshot().issues.some((i) =>
          i.owner === id && i.state !== 3 && !projects.includes(i.project))
        check(!openIssue, '请先转交该成员在移除项目中的未关闭缺陷', 409)
        Object.assign(members.find((m) => m.id === id), { role, projects })
        set('members', members)
        if (!projects.length) db.prepare('DELETE FROM sessions WHERE member=?').run(id)
      })
    },
  }
}
