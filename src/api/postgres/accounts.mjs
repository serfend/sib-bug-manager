import { assignable, roles } from '../../shared/permissions.mjs'
import { changeRole } from '../workspace/roles.mjs'
import { changeDepartment, checkProfileDepartment, departmentDirectory } from '../workspace/departments.mjs'
import { checkIdentityAvailable, inviteAccess, projectInvitees } from '../workspace/invites.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { loginPage, loginValues, revokeQuery, sessionValues } from '../workspace/login-activity.mjs'
import { current, founder, members, projects, requireSession, roleCatalog, teamWriter } from './team.mjs'

const initialized = async (tx) => !!await tx.one('SELECT 1 FROM accounts LIMIT 1')
const users = (tx) => tx.all('SELECT member AS id,login,disabled FROM accounts ORDER BY member')
async function departmentData(tx) {
  const saved = await tx.one('SELECT data FROM department_catalog')
  const rows = await tx.all('SELECT member AS id,login,disabled,profile FROM accounts ORDER BY member')
  return { catalog: saved ? JSON.parse(saved.data) : { rev: 0, items: [] }, rows }
}
const invite = (tx, digest) =>
  tx.one('SELECT * FROM invites WHERE digest=$1 AND expires>$2', [digest, Date.now()])

async function checkIdentity(tx, name, login, except = 0) {
  checkIdentityAvailable(await tx.one(`SELECT
    EXISTS(SELECT 1 FROM members WHERE name=$1) AS "usedName",
    EXISTS(SELECT 1 FROM accounts WHERE login=$2) AS "usedLogin",
    bool_or(invitee=$1) AS "heldName", bool_or(login=$2) AS "heldLogin"
    FROM invites WHERE expires>$3 AND id<>$4`, [name, login, Date.now(), except]))
}

function pg(sql) {
  let index = 0
  return sql.replaceAll('?', () => '$' + ++index)
}

async function record(tx, member, info, result) {
  const { values, cutoff } = loginValues(member, info, result)
  await tx.query('INSERT INTO login_history(member,time,method,result,ip,device) VALUES ($1,$2,$3,$4,$5,$6)', values)
  await tx.query('DELETE FROM login_history WHERE time<$1', [cutoff])
}

async function replaceSession(tx, member, session) {
  await tx.query('DELETE FROM sessions WHERE expires<=$1 OR digest=$2', [Date.now(), session.previous])
  await tx.query('INSERT INTO sessions(digest,member,expires,sid,started,seen,ip,device) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    sessionValues(member, session))
  if (session.method) await record(tx, member, session, 'success')
}

async function revokeCredentials(tx, member) {
  await tx.query('DELETE FROM sessions WHERE member=$1', [member])
  await tx.query("UPDATE mail_preferences SET data=(data::jsonb - 'loginCode')::text WHERE member=$1", [member])
}

async function setAccess(tx, id, { role, workspace = false, projects: ids, readOnly, issueRules }) {
  await tx.query('UPDATE members SET role=$1,workspace=$2,"readOnly"=$4,"issueRules"=$5 WHERE id=$3',
    [role, workspace, id, readOnly ?? null, issueRules ?? null])
  await tx.query('DELETE FROM member_projects WHERE member=$1', [id])
  if (!ids.length) return
  await tx.query(`INSERT INTO member_projects(member,project,position)
    SELECT $1, project, position-1 FROM unnest($2::int[]) WITH ORDINALITY AS p(project,position)`, [id, ids])
}

export function postgresAccounts(db) {
  const write = teamWriter(db)
  const admin = (digest, work, changed = false) => write(async (tx) => {
    const actor = await requireSession(tx, digest)
    check(actor.role === roles[0], '需要管理员权限', 403)
    return work(tx)
  }, { directory: true, changed })

  return {
    cookieId: db.cookieId,
    founder: () => db.read(founder),
    initialized: () => db.read(initialized),
    current: (digest) => db.read((tx) => current(tx, digest)),
    loginFailed: (member, info) => db.write(tx => record(tx, member, info, 'failed')),
    touch(digest, now, { ip, device }) {
      return db.write(tx => tx.query(`UPDATE sessions SET seen=$1,ip=$2,device=coalesce(device,$3)
        WHERE digest=$4 AND expires>$1 AND (seen IS NULL OR seen<$1)`, [now, ip, device, digest]))
    },
    activity(digest, query) {
      return db.read(async tx => {
        const actor = await requireSession(tx, digest)
        return loginPage((sql, args) => tx.all(pg(sql), args), actor.id, digest, query)
      })
    },
    revokeDevices(digest, scope, id) {
      return write(async tx => {
        const actor = await requireSession(tx, digest)
        const [sql, args] = revokeQuery(actor.id, digest, scope, id)
        const { rowCount } = await tx.query(pg(sql), args)
        check(scope !== 'one' || rowCount, '该设备已退出登录，请刷新列表', 409)
        return { count: rowCount, signedOut: !await current(tx, digest) }
      }, { directory: true })
    },
    invite: (digest) => db.read((tx) => invite(tx, digest)),
    preview: (digest) => db.read(async (tx) => {
      const row = await tx.one(`SELECT i.project,i.role,i.expires,i.invitee,i.login,p.name
        FROM invites i LEFT JOIN projects p ON p.id=i.project
        WHERE i.digest=$1 AND i.expires>$2`, [digest, Date.now()])
      if (!row) return
      const definition = (await roleCatalog(tx))?.find((r) => r.id === row.role)
      return { ...row, roleName: definition?.name }
    }),
    byLogin: (login) => db.read((tx) => tx.one('SELECT member,salt,hash,disabled FROM accounts WHERE login=$1', [login])),
    byMember: (member) => db.read((tx) => tx.one('SELECT salt,hash FROM accounts WHERE member=$1', [member])),
    readAvatar: (id, version) => db.read((tx) => tx.one(`SELECT a.avatar_png AS data,m.role,m.workspace,
      ARRAY(SELECT project FROM member_projects WHERE member=m.id) AS projects
      FROM members m JOIN accounts a ON a.member=m.id WHERE m.id=$1 AND m.avatar=$2`, [id, version])),
    saveAvatar(digest, id, base, avatar, data) {
      return write(async (tx) => {
        const actor = await requireSession(tx, digest)
        check(actor.id === id || actor.role === roles[0], '无权修改此用户头像', 403)
        const updated = await tx.one('UPDATE members SET avatar=$1 WHERE id=$2 AND avatar IS NOT DISTINCT FROM $3 RETURNING id',
          [avatar, id, base])
        check(updated, '头像已变更，请重新打开后再试', 409, 'AVATAR_CHANGED')
        await tx.query('UPDATE accounts SET avatar_png=$1 WHERE member=$2', [data, id])
      }, { directory: true })
    },
    readProfile: (id) => db.read((tx) => tx.one('SELECT login,profile FROM accounts WHERE member=$1', [id])),
    saveProfile(digest, id, rev, profile) {
      return write(async (tx) => {
        const actor = await requireSession(tx, digest)
        check(actor.id === id || actor.role === roles[0], '无权修改此用户资料', 403)
        if (actor.role !== roles[0] && profile.department) {
          const row = await tx.one(`SELECT profile->>'department' AS department,
            (SELECT data FROM department_catalog) AS catalog FROM accounts
            WHERE member=$1 AND coalesce((profile->>'rev')::bigint,0)=$2`, [id, rev])
          if (row) checkProfileDepartment(row.catalog, row.department, profile.department)
        }
        const updated = await tx.one(`UPDATE accounts SET profile=$1
          WHERE member=$2 AND coalesce((profile->>'rev')::bigint,0)=$3 RETURNING member`,
          [profile, id, rev])
        check(updated, '用户资料已变更，请重新载入后再编辑', 409, 'PROFILE_CHANGED')
      }, { changed: false })
    },

    register({ first, code, name, project, login, salt, hash }, session) {
      return write(async (tx) => {
        if (first) check(!await initialized(tx), '团队已初始化，请登录', 409)
        const row = first ? null : await invite(tx, code)
        const access = first ? null : inviteAccess(row, null, { name, login }, await roleCatalog(tx))
        await checkIdentity(tx, name, login, row?.id)
        if (first && project) await tx.query('INSERT INTO projects(name) VALUES ($1)', [project])
        const { id } = await tx.one('INSERT INTO members(name,role) VALUES ($1,$2) RETURNING id',
          [name, row?.role ?? roles[0]])
        if (row) {
          await setAccess(tx, id, { role: row.role, ...access })
          await tx.query('DELETE FROM invites WHERE id=$1', [row.id])
        }
        await tx.query('INSERT INTO accounts(member,login,salt,hash) VALUES ($1,$2,$3,$4)', [id, login, salt, hash])
        await replaceSession(tx, id, session)
        return id
      }, { directory: true })
    },

    acceptInvite(digest, code) {
      return write(async (tx) => {
        const actor = await requireSession(tx, digest)
        const row = await invite(tx, code)
        const access = inviteAccess(row, actor, undefined, await roleCatalog(tx))
        await setAccess(tx, actor.id, { role: actor.role, readOnly: actor.readOnly, issueRules: actor.issueRules, ...access })
        await tx.query('DELETE FROM invites WHERE id=$1', [row.id])
        return row.project
      }, { directory: true })
    },

    login({ member, salt }, session) {
      return write(async (tx) => {
        const account = await tx.one('SELECT disabled FROM accounts WHERE member=$1 AND salt=$2', [member, salt])
        check(account, '密码已更新，请重新登录', 401)
        check(!account.disabled, '账号已停用，请联系管理员', 403)
        await replaceSession(tx, member, session)
      }, { directory: true, changed: !!session.rotating })
    },
    emailLogin(email, change, session) {
      return write(async tx => {
        const row = await tx.one(`SELECT p.member,p.data FROM mail_preferences p JOIN accounts a ON a.member=p.member
          WHERE p.data::jsonb->>'loginEmail'=$1 AND NOT a.disabled FOR UPDATE OF p`, [email])
        if (!row) return
        const profile = JSON.parse(row.data)
        const result = change(profile, row.member)
        if (!result) return
        await tx.query('UPDATE mail_preferences SET data=$1 WHERE member=$2', [JSON.stringify(profile), row.member])
        if (!session) return result
        if (!result.verified) return record(tx, row.member, session, 'failed')
        await replaceSession(tx, row.member, session)
        return row.member
      }, { directory: !!session, changed: session?.rotating ? Boolean : false })
    },
    logout(digest) {
      return write((tx) => tx.query('DELETE FROM sessions WHERE digest=$1', [digest]), { directory: true })
    },
    password(id, salt, hash, session) {
      return write(async (tx) => {
        check((await requireSession(tx, session.previous)).id === id, '登录已失效，请重新登录', 401)
        await tx.query('UPDATE accounts SET salt=$1,hash=$2 WHERE member=$3', [salt, hash, id])
        await revokeCredentials(tx, id)
        await replaceSession(tx, id, session)
      }, { directory: true })
    },
    users(digest) {
      return db.read(async (tx) => {
        check((await requireSession(tx, digest)).role === roles[0], '需要管理员权限', 403)
        return users(tx)
      })
    },
    addProjectMembers(digest, project, ids) {
      return admin(digest, async (tx) => {
        check(await tx.one('SELECT 1 FROM projects WHERE id=$1', [project]), '项目不存在', 404)
        const catalog = await roleCatalog(tx)
        projectInvitees(project, ids, await members(tx, catalog ?? null), await users(tx), catalog)
        await tx.query(`INSERT INTO member_projects(member,project,position)
          SELECT m.id, $1, coalesce(max(p.position) + 1, 0)
          FROM unnest($2::int[]) AS m(id) LEFT JOIN member_projects p ON p.member=m.id
          GROUP BY m.id`, [project, ids])
      }, true)
    },
    setDisabled(digest, id, disabled) {
      return admin(digest, async (tx) => {
        const target = await tx.one('SELECT role FROM members WHERE id=$1', [id])
        check(target && target.role !== roles[0], '不能更改管理员账号状态', 403)
        const updated = await tx.one('UPDATE accounts SET disabled=$1 WHERE member=$2 AND disabled<>$1 RETURNING member',
          [disabled, id])
        check(updated, '账号状态已变更，请刷新后重试', 409)
        if (disabled) await revokeCredentials(tx, id)
      }, true)
    },
    invites(digest) {
      return db.read(async (tx) => {
        check((await requireSession(tx, digest)).role === roles[0], '需要管理员权限', 403)
        return tx.all(`SELECT id,project,role,expires,invitee,login FROM invites
          WHERE expires>$1 ORDER BY expires DESC`, [Date.now()])
      })
    },
    createInvite(digest, { code, project, role, expires, invitee = null, login = null }) {
      return admin(digest, async (tx) => {
        check(assignable(role, await roleCatalog(tx)), '请选择可邀请的成员角色')
        check(project === null || (await projects(tx)).some((p) => p.id === project))
        await tx.query('DELETE FROM invites WHERE expires<=$1', [Date.now()])
        if (invitee || login) await checkIdentity(tx, invitee, login)
        const { id } = await tx.one(`INSERT INTO invites(digest,project,role,expires,invitee,login)
          VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [code, project, role, expires, invitee, login])
        return id
      })
    },
    revoke(digest, id) {
      return admin(digest, (tx) => tx.query('DELETE FROM invites WHERE id=$1', [id]))
    },
    departments(digest) {
      return db.read(async tx => {
        check((await requireSession(tx, digest)).role === roles[0], '需要管理员权限', 403)
        const { catalog, rows } = await departmentData(tx)
        return departmentDirectory(catalog, rows)
      })
    },
    changeDepartment(digest, input) {
      return admin(digest, async tx => {
        const { catalog, rows } = await departmentData(tx)
        const next = changeDepartment(catalog, rows, input)
        await tx.query(`INSERT INTO department_catalog(data) VALUES ($1)
          ON CONFLICT (singleton) DO UPDATE SET data=excluded.data`, [JSON.stringify(next.catalog)])
        if (next.changed.length) {
          await tx.query(`UPDATE accounts a SET profile=changes.profile
            FROM jsonb_to_recordset($1::jsonb) AS changes(id int, profile jsonb) WHERE a.member=changes.id`,
            [JSON.stringify(next.changed.map(({ id, profile }) => ({ id, profile })))])
        }
        return next.result
      })
    },
    changeRole(digest, input) {
      return admin(digest, async (tx) => {
        const removing = input.action === 'delete' && typeof input.id === 'string'
        const { catalog, id } = changeRole(await roleCatalog(tx), input,
          removing && await tx.one('SELECT 1 FROM members WHERE role=$1', [input.id]),
          removing && await tx.one('SELECT 1 FROM invites WHERE role=$1 AND expires>$2', [input.id, Date.now()]))
        await tx.query('INSERT INTO role_catalog(data) VALUES ($1) ON CONFLICT(singleton) DO UPDATE SET data=excluded.data',
          [JSON.stringify(catalog)])
        return id
      }, true)
    },
    changeMember(digest, change) {
      return admin(digest, async (tx) => {
        const catalog = await roleCatalog(tx)
        const access = change(await members(tx, catalog ?? null), await projects(tx), catalog)
        const { id, workspace, projects: allowed } = access
        check(workspace || !await tx.one(`SELECT 1 FROM issues WHERE state<>3 AND
          (owner=$1 OR (extra::json->'owners')::jsonb @> jsonb_build_array($1::int)) AND
          NOT (project=ANY($2::int[])) LIMIT 1`, [id, allowed]),
          '请先转交该成员在移除项目中的未关闭缺陷', 409)
        await setAccess(tx, id, access)
        if (!workspace && !allowed.length) await tx.query('DELETE FROM sessions WHERE member=$1', [id])
      }, true)
    },
  }
}
