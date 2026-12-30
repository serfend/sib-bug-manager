import { randomBytes } from 'node:crypto'
import { roles } from '../../shared/workspace.mjs'
import { assignable, isAdmin } from '../../shared/permissions.mjs'
import { changeRole } from '../workspace/roles.mjs'
import { changeDepartment, checkProfileDepartment, departmentDirectory } from '../workspace/departments.mjs'
import { ownerIds } from '../../shared/issue-owners.mjs'
import { checkIdentityAvailable, inviteAccess, projectInvitees } from '../workspace/invites.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { loginPage, loginValues, revokeQuery, sessionValues, sqliteLoginSchema } from '../workspace/login-activity.mjs'
import { mailPreferencesTable } from '../notifications/mail-storage.mjs'

// All callbacks passed to the SQLite transaction must finish synchronously.
export function sqliteAccounts({ db, getMembers, getFounder, getRoleCatalog, transaction, get, set, snapshot }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      member INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, member INTEGER NOT NULL REFERENCES accounts(member), expires INTEGER NOT NULL
    );
    ${mailPreferencesTable};
    CREATE UNIQUE INDEX IF NOT EXISTS login_email ON mail_preferences(json_extract(data,'$.loginEmail'));
  `)
  if (!db.prepare("SELECT 1 FROM workspace WHERE key='cookieId'").get()) {
    set('cookieId', randomBytes(9).toString('base64url'))
  }
  const maxInviteId = () => db.prepare('SELECT coalesce(max(id),0) AS id FROM invites').get().id
  transaction(() => {
    sqliteLoginSchema(db)
    const columns = db.prepare('PRAGMA table_info(accounts)').all()
    if (!columns.some((c) => c.name === 'disabled')) {
      db.exec('ALTER TABLE accounts ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1))')
    }
    if (!columns.some((c) => c.name === 'profile')) {
      db.exec('ALTER TABLE accounts ADD COLUMN profile TEXT')
    }
    if (!columns.some((c) => c.name === 'avatar_png')) {
      db.exec('ALTER TABLE accounts ADD COLUMN avatar_png BLOB')
    }
    // Older databases require a project ID. Only new workspace invitations use NULL.
    const legacy = db.prepare('PRAGMA table_info(invites)').all().some((c) => c.name === 'project' && c.notnull)
    if (legacy) db.exec('ALTER TABLE invites RENAME TO project_invites')
    db.exec(`CREATE TABLE IF NOT EXISTS invites (
      id INTEGER PRIMARY KEY, digest TEXT UNIQUE NOT NULL, project INTEGER, role TEXT NOT NULL,
      expires INTEGER NOT NULL
    )`)
    if (legacy) db.exec(`
      INSERT INTO invites SELECT id,digest,project,role,expires FROM project_invites;
      DROP TABLE project_invites;
    `)
    if (!db.prepare('PRAGMA table_info(invites)').all().some((c) => c.name === 'invitee')) {
      db.exec('ALTER TABLE invites ADD COLUMN invitee TEXT; ALTER TABLE invites ADD COLUMN login TEXT')
    }
    // Remember legacy IDs before the highest invite can be revoked or accepted.
    const id = maxInviteId()
    if (!db.prepare("SELECT 1 FROM workspace WHERE key='lastInviteId'").get() || get('lastInviteId') < id) {
      set('lastInviteId', id)
    }
  })
  const initialized = () => !!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()
  const invite = (digest) => db.prepare('SELECT * FROM invites WHERE digest=? AND expires>?').get(digest, Date.now())
  function checkIdentity(members, name, login, except = 0) {
    const held = db.prepare(`SELECT max(invitee=?) AS heldName, max(login=?) AS heldLogin
      FROM invites WHERE expires>? AND id<>?`).get(name, login, Date.now(), except)
    checkIdentityAvailable({
      usedName: members.some((m) => m.name === name),
      usedLogin: db.prepare('SELECT 1 FROM accounts WHERE login=?').get(login),
      ...held,
    })
  }
  function current(digest) {
    const session = db.prepare('SELECT member FROM sessions WHERE digest=? AND expires>?').get(digest, Date.now())
    if (session) return getMembers().find((m) => m.id === session.member)
  }
  function users(digest) {
    check(current(digest)?.role === roles[0], '需要管理员权限', 403)
    return db.prepare('SELECT member AS id,login,disabled FROM accounts ORDER BY member').all()
      .map(({ id, login, disabled }) => ({ id, login, disabled: !!disabled }))
  }
  function departmentData(digest) {
    check(current(digest)?.role === roles[0], '需要管理员权限', 403)
    const saved = db.prepare("SELECT data FROM workspace WHERE key='departmentCatalog'").get()
    const rows = db.prepare('SELECT member AS id,login,disabled,profile FROM accounts ORDER BY member').all()
    for (const row of rows) if (row.profile) row.profile = JSON.parse(row.profile)
    return { catalog: saved ? JSON.parse(saved.data) : { rev: 0, items: [] }, rows }
  }
  function record(id, info, result) {
    const { values, cutoff } = loginValues(id, info, result)
    db.prepare('INSERT INTO login_history(member,time,method,result,ip,device) VALUES (?,?,?,?,?,?)').run(...values)
    db.prepare('DELETE FROM login_history WHERE time<?').run(cutoff)
  }
  function replaceSession(id, session) {
    db.prepare('DELETE FROM sessions WHERE expires<=? OR digest=?').run(Date.now(), session.previous)
    db.prepare('INSERT INTO sessions(digest,member,expires,sid,started,seen,ip,device) VALUES (?,?,?,?,?,?,?,?)')
      .run(...sessionValues(id, session))
    if (session.method) record(id, session, 'success')
  }
  function revokeCredentials(id) {
    db.prepare('DELETE FROM sessions WHERE member=?').run(id)
    db.prepare("UPDATE mail_preferences SET data=json_remove(data,'$.loginCode') WHERE member=?").run(id)
  }
  return {
    cookieId: get('cookieId'),
    founder: getFounder,
    initialized, invite, current,
    loginFailed: (id, info) => transaction(() => record(id, info, 'failed')),
    touch(digest, now, { ip, device }) {
      db.prepare('UPDATE sessions SET seen=?,ip=?,device=coalesce(device,?) WHERE digest=? AND expires>?')
        .run(now, ip, device, digest, now)
    },
    activity(digest, query) {
      const actor = current(digest)
      check(actor, '登录已失效，请重新登录', 401)
      return loginPage((sql, args) => db.prepare(sql).all(...args), actor.id, digest, query)
    },
    revokeDevices(digest, scope, id) {
      return transaction(() => {
        const actor = current(digest)
        check(actor, '登录已失效，请重新登录', 401)
        const [sql, args] = revokeQuery(actor.id, digest, scope, id)
        const { changes } = db.prepare(sql).run(...args)
        check(scope !== 'one' || changes, '该设备已退出登录，请刷新列表', 409)
        return { count: changes, signedOut: !current(digest) }
      })
    },
    preview(code) {
      const row = invite(code)
      if (!row) return
      const { project, role, expires, invitee, login } = row
      const name = project === null ? null : get('projects').find((p) => p.id === project)?.name
      const definition = getRoleCatalog()?.find((r) => r.id === role)
      return { project, role, expires, name, invitee, login, roleName: definition?.name }
    },
    byLogin: (login) => db.prepare('SELECT member,salt,hash,disabled FROM accounts WHERE login=?').get(login),
    byMember: (id) => db.prepare('SELECT salt,hash FROM accounts WHERE member=?').get(id),
    readAvatar(id, version) {
      const member = getMembers().find((m) => m.id === id && m.avatar === version)
      if (member) return { ...member, data: db.prepare('SELECT avatar_png FROM accounts WHERE member=?').get(id)?.avatar_png }
    },
    saveAvatar(digest, id, base, avatar, data) {
      transaction(() => {
        const actor = current(digest)
        check(actor && (actor.id === id || isAdmin(actor)), '无权修改此用户头像', 403)
        const members = get('members')
        const member = members.find((m) => m.id === id)
        check(member && (member.avatar ?? null) === base, '头像已变更，请重新打开后再试', 409, 'AVATAR_CHANGED')
        if (avatar) member.avatar = avatar
        else delete member.avatar
        db.prepare('UPDATE accounts SET avatar_png=? WHERE member=?').run(data, id)
        set('members', members)
      })
    },
    readProfile(id) {
      const account = db.prepare('SELECT login,profile FROM accounts WHERE member=?').get(id)
      if (account?.profile) account.profile = JSON.parse(account.profile)
      return account
    },
    saveProfile(digest, id, rev, profile) {
      transaction(() => {
        const actor = current(digest)
        check(actor && (actor.id === id || isAdmin(actor)), '无权修改此用户资料', 403)
        if (!isAdmin(actor) && profile.department) {
          const row = db.prepare(`SELECT profile->>'department' AS department,
            (SELECT data FROM workspace WHERE key='departmentCatalog') AS catalog FROM accounts
            WHERE member=? AND coalesce(profile->>'rev',0)=?`).get(id, rev)
          if (row) checkProfileDepartment(row.catalog, row.department, profile.department)
        }
        const result = db.prepare("UPDATE accounts SET profile=? WHERE member=? AND coalesce(json_extract(profile,'$.rev'),0)=?")
          .run(JSON.stringify(profile), id, rev)
        check(result.changes, '用户资料已变更，请重新载入后再编辑', 409, 'PROFILE_CHANGED')
      })
    },
    register({ first, code, name, project, login, salt, hash }, session) {
      return transaction(() => {
        if (first) check(!initialized(), '团队已初始化，请登录', 409)
        const row = first ? null : invite(code)
        const access = first ? { workspace: false, projects: [] } : inviteAccess(row, null, { name, login }, getRoleCatalog())
        const members = get('members')
        checkIdentity(members, name, login, row?.id)
        const id = 100001 + members.length
        set('members', [
          ...members,
          { id, name, role: row?.role ?? roles[0], ...access },
        ])
        if (first && project) set('projects', [{ id: 1, name: project }])
        if (row) db.prepare('DELETE FROM invites WHERE id=?').run(row.id)
        db.prepare('INSERT INTO accounts(member,login,salt,hash) VALUES (?,?,?,?)').run(id, login, salt, hash)
        replaceSession(id, session)
        return id
      })
    },
    acceptInvite(digest, code) {
      return transaction(() => {
        const actor = current(digest)
        check(actor, '登录已失效，请重新登录', 401)
        const row = invite(code)
        const access = inviteAccess(row, actor, undefined, getRoleCatalog())
        const members = get('members')
        Object.assign(members.find((m) => m.id === actor.id), access)
        set('members', members)
        db.prepare('DELETE FROM invites WHERE id=?').run(row.id)
        return row.project
      })
    },
    login({ member, salt }, session) {
      transaction(() => {
        const account = db.prepare('SELECT disabled FROM accounts WHERE member=? AND salt=?').get(member, salt)
        check(account, '密码已更新，请重新登录', 401)
        check(!account.disabled, '账号已停用，请联系管理员', 403)
        replaceSession(member, session)
      })
    },
    emailLogin(email, change, session) {
      return transaction(() => {
        const row = db.prepare(`SELECT p.member,p.data FROM mail_preferences p JOIN accounts a ON a.member=p.member
          WHERE json_extract(p.data,'$.loginEmail')=? AND a.disabled=0`).get(email)
        if (!row) return
        const profile = JSON.parse(row.data)
        const result = change(profile, row.member)
        if (!result) return
        db.prepare('UPDATE mail_preferences SET data=? WHERE member=?').run(JSON.stringify(profile), row.member)
        if (!session) return result
        if (!result.verified) return record(row.member, session, 'failed')
        replaceSession(row.member, session)
        return row.member
      })
    },
    logout(digest) {
      db.prepare('DELETE FROM sessions WHERE digest=?').run(digest)
    },
    password(id, salt, hash, session) {
      transaction(() => {
        check(current(session.previous)?.id === id, '登录已失效，请重新登录', 401)
        db.prepare('UPDATE accounts SET salt=?,hash=? WHERE member=?').run(salt, hash, id)
        revokeCredentials(id)
        replaceSession(id, session)
      })
    },
    users,
    departments(digest) {
      return transaction(() => {
        const { catalog, rows } = departmentData(digest)
        return departmentDirectory(catalog, rows)
      })
    },
    changeDepartment(digest, input) {
      return transaction(() => {
        const { catalog, rows } = departmentData(digest)
        const next = changeDepartment(catalog, rows, input)
        set('departmentCatalog', next.catalog)
        const update = db.prepare('UPDATE accounts SET profile=? WHERE member=?')
        for (const row of next.changed) update.run(JSON.stringify(row.profile), row.id)
        return next.result
      })
    },
    addProjectMembers(digest, project, ids) {
      transaction(() => {
        const accounts = users(digest)
        check(get('projects').some((p) => p.id === project), '项目不存在', 404)
        const members = get('members')
        for (const member of projectInvitees(project, ids, members, accounts, getRoleCatalog())) {
          member.projects = [...(member.projects ?? []), project]
        }
        set('members', members)
      })
    },
    setDisabled(digest, id, disabled) {
      transaction(() => {
        check(current(digest)?.role === roles[0], '需要管理员权限', 403)
        const target = getMembers().find((m) => m.id === id)
        check(target && !isAdmin(target), '不能更改管理员账号状态', 403)
        const result = db.prepare('UPDATE accounts SET disabled=? WHERE member=? AND disabled=?')
          .run(Number(disabled), id, Number(!disabled))
        check(result.changes, '账号状态已变更，请刷新后重试', 409)
        if (disabled) revokeCredentials(id)
      })
    },
    invites() {
      return db.prepare(`SELECT id,project,role,expires,invitee,login FROM invites
        WHERE expires>? ORDER BY expires DESC`).all(Date.now())
    },
    createInvite(_digest, { code, project, role, expires, invitee = null, login = null }) {
      return transaction(() => {
        check(assignable(role, getRoleCatalog()), '请选择可邀请的成员角色')
        check(project === null || get('projects').some((p) => p.id === project))
        const id = Math.max(0, get('lastInviteId'), maxInviteId()) + 1
        check(Number.isInteger(id) && id <= 2_147_483_647, '邀请编号已用尽', 409)
        db.prepare('DELETE FROM invites WHERE expires<=?').run(Date.now())
        if (invitee || login) checkIdentity(getMembers(), invitee, login)
        db.prepare('INSERT INTO invites(id,digest,project,role,expires,invitee,login) VALUES (?,?,?,?,?,?,?)')
          .run(id, code, project, role, expires, invitee, login)
        set('lastInviteId', id)
        return id
      })
    },
    revoke(_digest, id) {
      db.prepare('DELETE FROM invites WHERE id=?').run(id)
    },
    changeRole(digest, input) {
      return transaction(() => {
        check(current(digest)?.role === roles[0], '需要管理员权限', 403)
        const removing = input.action === 'delete' && typeof input.id === 'string'
        const { catalog, id } = changeRole(getRoleCatalog(), input,
          removing && get('members').some((m) => m.role === input.id),
          removing && db.prepare('SELECT 1 FROM invites WHERE role=? AND expires>?').get(input.id, Date.now()))
        set('roleCatalog', catalog)
        return id
      })
    },
    changeMember(_digest, change) {
      transaction(() => {
        const members = get('members')
        const { id, role, projects, workspace = false, readOnly, issueRules } = change(members, get('projects'), getRoleCatalog())
        const openIssue = !workspace && snapshot().issues.some((i) =>
          i.state !== 3 && !projects.includes(i.project) && ownerIds(i).includes(id))
        check(!openIssue, '请先转交该成员在移除项目中的未关闭缺陷', 409)
        Object.assign(members.find((m) => m.id === id), { role, projects, workspace, readOnly, issueRules })
        set('members', members)
        if (!workspace && !projects.length) db.prepare('DELETE FROM sessions WHERE member=?').run(id)
      })
    },
  }
}
