import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import express from 'express'
import { maxUpload } from '../hot-package.mjs'
import { loginId, validLogin, validName, loginHint, nameHint } from '../../shared/account-identity.mjs'
import { avatarSide, profileError, profileFields } from '../../shared/user-profile.mjs'
import { validPngIcon } from '../attachments/attachment-validation.mjs'
import {
  assignable, hasAccess, hasWorkspaceAccess, isAdmin, issueActions, issueLimitOptions, sameIssueRules, sameLimits,
} from '../../shared/permissions.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { mailAvailable } from '../notifications/mail.mjs'
import { mountEmailLogin } from './email-login.mjs'
import { loginQuery } from '../workspace/login-activity.mjs'
import { clientInfo } from './client-info.mjs'

const derive = promisify(scrypt)
const token = () => randomBytes(32).toString('base64url')
const digest = (text) => createHash('sha256').update(text).digest('hex')
const hashPassword = (password, salt) =>
  derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
const ttl = 7 * 86400000
const validMemberId = (id) => Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647

// "name" on an invite preview is the project name, not the recipient.
function preset({ invitee, login }) {
  if (invitee || login) return { name: invitee || undefined, login: login || undefined }
}

function validLimits(value, projects, valid = (area) => ['issues', 'tests', 'all'].includes(area)) {
  return value === undefined || (value && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([key, area]) => String(Number(key)) === key &&
      projects.has(Number(key)) && valid(area)))
}

function validIssueRules(rules) {
  return rules && typeof rules === 'object' && !Array.isArray(rules) && Object.keys(rules).length > 0 &&
    Object.entries(rules).every(([key, limit]) =>
      Object.hasOwn(issueActions, key) && issueLimitOptions(key).includes(limit))
}

export function installAccounts(router, accounts, broadcast, updates, { mail, key }) {
  const cookie = 'sib_' + accounts.cookieId
  const crossSite = process.env.SIB_CROSS_SITE_COOKIE === '1'
  const cookieOptions = {
    path: '/team/api',
    httpOnly: true,
    sameSite: crossSite ? 'none' : 'strict',
    secure: crossSite || process.env.SIB_SECURE_COOKIE === '1',
  }
  function ticket(req) {
    return req.headers.cookie
      ?.split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
  }
  function current(req) {
    const sid = ticket(req)
    if (sid) return accounts.current(digest(sid))
  }
  async function issueSession(req, res, method, work) {
    const secret = token()
    const member = await work({
      method, ...clientInfo(req),
      previous: digest(ticket(req) || ''),
      digest: digest(secret),
      expires: Date.now() + ttl,
    })
    // An optional audit name lookup must not invalidate a committed session rotation.
    if (!req.sibActor) {
      req.sibActor = { id: member }
      try { req.sibActor = await accounts.current(digest(secret)) ?? req.sibActor }
      catch { console.warn('无法读取登录用户的日志显示名') }
    }
    res.cookie(cookie, secret, { ...cookieOptions, maxAge: ttl })
    res.json({ member })
  }

  // Bound concurrent password work as well as repeated sign-in attempts.
  const attempts = new Map()
  let busy = 0
  async function passwordWork(key, work) {
    const now = Date.now()
    for (const [k, item] of attempts) if (item.until <= now) attempts.delete(k)
    const entry = attempts.get(key) || { until: now + 60000, count: 0 }
    check(busy < 3 && entry.count < 8 && attempts.size < 500, '尝试次数过多，请稍后重试', 429)
    busy++
    entry.count++
    attempts.set(key, entry)
    try {
      await work()
      attempts.delete(key)
    } finally {
      busy--
    }
  }
  async function confirmPassword(id, password) {
    check(typeof password === 'string' && password.length > 0 && password.length <= 128, '请输入当前密码')
    await passwordWork('password:' + id, async () => {
      const row = await accounts.byMember(id)
      const verified = await hashPassword(password, row.salt)
      check(timingSafeEqual(row.hash, verified), '当前密码不正确')
    })
  }
  router.get('/api/auth/status', async (req, res) => {
    req.sibActor = await current(req)
    res.json({
      initialized: await accounts.initialized(),
      member: req.sibActor?.id,
      emailLogin: await mail.settings().then(mailAvailable, () => false),
      setupKey: !!process.env.SIB_SETUP_KEY,
      teamOnly: true,
    })
  })
  router.use('/api/auth', (req, res, next) => {
    if (req.method !== 'GET') check(req.is('application/json') && req.body, '请求格式不正确')
    next()
  })
  mountEmailLogin(router, { accounts, mail, key, issueSession, ticket, broadcast })
  router.post('/api/auth/invite', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    req.sibActor = await current(req)
    const { code } = req.body
    const row = typeof code === 'string' && await accounts.preview(digest(code))
    check(row, '邀请无效、已使用或已过期', 403)
    const { project, role, name, expires } = row
    const actor = req.sibActor
    res.json({ project, role, roleName: row.roleName, name, expires, preset: preset(row), account: actor && {
      id: actor.id, name: actor.name, role: actor.role, roleName: actor.roleName,
      authorized: project === null ? hasWorkspaceAccess(actor) : hasAccess(actor, project),
    } })
  })
  router.post('/api/auth/register', async (req, res) => {
    const { password, code, project, key } = req.body
    const first = !await accounts.initialized()
    let firstProject = null
    let invitation
    if (first) {
      check(!process.env.SIB_SETUP_KEY || key === process.env.SIB_SETUP_KEY, '初始化密钥不正确', 403)
      if (project != null) {
        check(typeof project === 'string' && project.trim().length <= 18, '项目名称无效，最多 18 个字符')
        firstProject = project.trim() || null
      }
    } else {
      invitation = typeof code === 'string' && await accounts.invite(digest(code))
      check(invitation, '邀请无效、已使用或已过期', 403)
    }
    const { name = invitation?.invitee, login: rawLogin = invitation?.login } = req.body
    const login = loginId(rawLogin)
    check(validName(name), nameHint)
    check(validLogin(login), loginHint)
    check(
      typeof password === 'string' && password.length >= 12 && password.length <= 128,
      '密码需为 12 到 128 个字符',
    )
    await passwordWork('register', async () => {
      const salt = token()
      const hash = await hashPassword(password, salt)
      // Recheck setup / consume the invite atomically after password derivation.
      await issueSession(req, res, 'register', (session) => accounts.register({
        first, code: first ? null : digest(code), name: name.trim(),
        project: firstProject, login, salt, hash,
      }, session))
      broadcast()
    })
  })
  router.post('/api/auth/login', async (req, res) => {
    const login = loginId(req.body.login)
    const { password } = req.body
    check(
      login && login.length <= 80 && typeof password === 'string' && password.length <= 128,
      '请输入账号和密码',
    )
    await passwordWork('login:' + login, async () => {
      const row = await accounts.byLogin(login)
      const hash = await hashPassword(password, row?.salt ?? token())
      const rotating = !!ticket(req)
      try {
        check(row && timingSafeEqual(row.hash, hash), '账号或密码不正确', 401)
        check(!row.disabled, '账号已停用，请联系管理员', 403)
        // A password change during the asynchronous verification must invalidate this attempt too.
        await issueSession(req, res, 'password', async (session) => {
          await accounts.login(row, { ...session, rotating })
          return row.member
        })
      } catch (error) {
        if (row && (error.status === 401 || error.status === 403)) {
          try { await accounts.loginFailed(row.member, { method: 'password', ...clientInfo(req) }) }
          catch { console.warn('无法记录登录失败事件') }
        }
        throw error
      }
      if (rotating) broadcast()
    })
  })
  router.post('/api/auth/logout', async (req, res) => {
    req.sibActor = await current(req)
    await accounts.logout(digest(ticket(req) || ''))
    res.clearCookie(cookie, cookieOptions)
    res.json({ ok: true })
    broadcast()
  })
  // Throttle activity writes without extending session expiry or counting SSE heartbeats.
  const touched = new Map()
  router.use('/api', async (req, res, next) => {
    req.sibSession = digest(ticket(req) || '')
    req.sibActor = await current(req)
    if (!req.sibActor) return res.status(401).json({ message: '请登录团队账号' })
    const requested = req.headers['x-sib-actor'] ?? req.body?.actor
    check(requested === undefined || Number(requested) === req.sibActor.id, '登录身份已变化，请刷新页面', 409)
    const now = Date.now()
    if ((touched.get(req.sibSession) ?? 0) <= now - 60000) {
      if (touched.size >= 4096) touched.delete(touched.keys().next().value)
      touched.set(req.sibSession, now)
      try { await accounts.touch(req.sibSession, now, clientInfo(req)) }
      catch { console.warn('无法更新设备活动时间') }
    }
    next()
  })
  for (const path of ['devices', 'login-history']) {
    router.get('/api/auth/' + path, async (req, res) => {
      check(req.query.actor === String(req.sibActor.id), '登录身份已变化，请刷新页面', 409)
      res.json(await accounts.activity(req.sibSession, loginQuery(req.query, path === 'login-history')))
    })
  }
  router.post('/api/auth/devices/revoke', async (req, res) => {
    const { actor, scope, id } = req.body
    check(actor === req.sibActor.id && ['one', 'others', 'all'].includes(scope), '请选择要下线的设备')
    check(scope === 'one' ? typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) : id === undefined)
    const result = await accounts.revokeDevices(req.sibSession, scope, id)
    if (result.signedOut) res.clearCookie(cookie, cookieOptions)
    res.json(result)
    broadcast()
  })
  router.post('/api/auth/accept', async (req, res) => {
    const { code, actor } = req.body
    check(typeof code === 'string' && actor === req.sibActor.id, '请确认接受邀请的账号')
    const project = await accounts.acceptInvite(req.sibSession, digest(code))
    res.json({ project })
    broadcast()
  })
  router.post('/api/auth/password', async (req, res) => {
    const { oldPassword, password } = req.body
    const id = req.sibActor.id
    check(typeof oldPassword === 'string' && oldPassword.length <= 128, '请输入当前密码')
    check(
      typeof password === 'string' && password.length >= 12 && password.length <= 128,
      '新密码需为 12 到 128 个字符',
    )
    check(oldPassword !== password, '新密码不能与当前密码相同')
    await passwordWork('password:' + id, async () => {
      const row = await accounts.byMember(id)
      const verified = await hashPassword(oldPassword, row.salt)
      check(timingSafeEqual(row.hash, verified), '当前密码不正确', 400)
      const salt = token()
      const hash = await hashPassword(password, salt)
      await issueSession(req, res, 'renew', async (session) => {
        await accounts.password(id, salt, hash, session)
        return id
      })
      broadcast()
    })
  })
  // Contact details are private account data, separate from synced members and verified mail preferences.
  router.get('/api/auth/profile', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const id = Number(req.query.id)
    check(typeof req.query.id === 'string' && validMemberId(id))
    check(id === req.sibActor.id || isAdmin(req.sibActor), '无权查看此用户资料', 403)
    const account = await accounts.readProfile(id)
    check(account, '账号不存在', 404)
    res.json(account)
  })
  router.post('/api/auth/profile', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const { actor, id, rev, fields } = req.body
    check(actor === req.sibActor.id && validMemberId(id))
    check(id === actor || isAdmin(req.sibActor), '无权修改此用户资料', 403)
    check(Number.isSafeInteger(rev) && rev >= 0 && fields && typeof fields === 'object' &&
      !Array.isArray(fields) && Object.keys(fields).every((key) => Object.hasOwn(profileFields, key)))
    const profile = { rev: rev + 1, updated: Date.now() }
    for (const key of Object.keys(profileFields)) {
      const error = profileError(key, fields[key])
      check(!error, error, 400, key)
      profile[key] = fields[key].trim()
    }
    await accounts.saveProfile(req.sibSession, id, rev, profile)
    res.json(profile)
  })
  router.post('/api/auth/avatar', async (req, res) => {
    const { actor, id, base, png } = req.body
    check(actor === req.sibActor.id && validMemberId(id) && (base === null || typeof base === 'string'))
    check(id === actor || isAdmin(req.sibActor), '无权修改此用户头像', 403)
    check(png === null || (typeof png === 'string' && png.length <= 120000 && validPngIcon(png, avatarSide)),
      '头像格式不正确，请重新选择图片')
    await accounts.saveAvatar(req.sibSession, id, base, png ? token() : null, png ? Buffer.from(png, 'base64') : null)
    res.json({ ok: true })
    broadcast()
  })
  router.get('/api/avatars/:id/:version', async (req, res) => {
    const id = Number(req.params.id)
    check(validMemberId(id))
    const actor = req.sibActor
    const target = await accounts.readAvatar(id, req.params.version)
    // Use the same project overlap as the member directory, even for previously issued URLs.
    const visible = target && (actor.id === id || isAdmin(actor) ||
      (hasWorkspaceAccess(actor) && hasWorkspaceAccess(target)) ||
      actor.projects?.some((p) => hasAccess(target, p)) || target.projects?.some((p) => hasAccess(actor, p)))
    check(visible && target.data, '头像不存在', 404)
    res.set({ 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox" })
    res.send(Buffer.from(target.data))
  })
  router.use('/api/admin', (req, res, next) => {
    check(isAdmin(req.sibActor), '需要管理员权限', 403)
    next()
  })
  router.use('/api/admin/updates', async (req, _res, next) => {
    check(req.sibActor.id === await accounts.founder(), '仅建队的超级管理员可更新系统', 403)
    if (req.method !== 'GET') {
      check(updates, '此服务不支持网页热更新，请使用完整发布包。', 409)
      check(req.headers['x-sib-actor'] === String(req.sibActor.id), '请刷新后重试', 409)
    }
    next()
  })
  router.get('/api/admin/updates', (_req, res) => res.json(updates?.status() ?? { enabled: false }))
  router.post('/api/admin/updates/inspect', express.raw({
    type: 'application/octet-stream', limit: maxUpload, inflate: false,
  }), async (req, res) => {
    check(Buffer.isBuffer(req.body), '请选择热更新包')
    const actor = await current(req)
    check(actor && actor.id === req.sibActor.id && isAdmin(actor), '登录已失效，请重新登录', 401)
    res.json(updates.inspect(req.body, req.sibSession))
  })
  router.post('/api/admin/updates/install', async (req, res) => {
    check(req.is('application/octet-stream') && !req.headers['content-encoding'], '请选择完整升级包。')
    const ready = await updates.install(req, req.headers['x-sib-update'], req.sibSession, async () => {
      const actor = await current(req)
      check(actor && isAdmin(actor) && actor.id === req.sibActor.id && actor.id === await accounts.founder(),
        '登录已失效，请重新登录', 401)
    })
    res.status(202).json({ id: ready.id, target: ready.target })
    ready.start()
  })
  router.use('/api/admin', (req, _res, next) => {
    if (req.method !== 'GET') check(req.is('application/json') && req.body, '请求格式不正确')
    next()
  })
  router.post('/api/admin/updates/apply', (req, res) => res.json(updates.change(req.body, req.sibSession)))
  router.get('/api/admin/users', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await accounts.users(req.sibSession))
  })
  router.get('/api/admin/departments', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json(await accounts.departments(req.sibSession))
  })
  router.post('/api/admin/departments', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    check(req.body.actor === req.sibActor.id, '登录身份已变化，请刷新页面', 409)
    res.json(await accounts.changeDepartment(req.sibSession, req.body))
  })
  router.post('/api/admin/project-members', async (req, res) => {
    const { actor, project, ids } = req.body
    const validId = (id) => Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647
    check(actor === req.sibActor.id && validId(project) && Array.isArray(ids) && ids.length &&
      ids.every(validId) && new Set(ids).size === ids.length, '请选择有效的项目和用户')
    await accounts.addProjectMembers(req.sibSession, project, ids)
    res.json({ ok: true })
    broadcast()
  })
  router.post('/api/admin/user-status', async (req, res) => {
    const { actor, id, disabled } = req.body
    check(actor === req.sibActor.id && Number.isSafeInteger(id) && typeof disabled === 'boolean', '账号或状态无效')
    await accounts.setDisabled(req.sibSession, id, disabled)
    res.json({ ok: true })
    broadcast()
  })
  router.get('/api/admin/invites', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const rows = await accounts.invites(req.sibSession)
    res.json(rows.map(({ id, role, project, expires, invitee, login }) =>
      ({ id, role, project, expires, preset: preset({ invitee, login }) })))
  })
  router.post('/api/admin/invites', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const { project, role, scope = 'project', name = '', login: rawLogin = '' } = req.body
    check(scope === 'workspace' ? project === undefined : scope === 'project' && Number.isSafeInteger(project),
      '请选择有效的分享范围')
    const login = loginId(rawLogin)
    check(typeof name === 'string' && (!name.trim() || validName(name)), nameHint)
    check(typeof rawLogin === 'string' && (!login || validLogin(login)), loginHint)
    const invitee = name.trim() || null
    const code = token()
    const expires = Date.now() + 86400000
    const id = await accounts.createInvite(req.sibSession, {
      code: digest(code), project: scope === 'workspace' ? null : project, role, expires, invitee, login: login || null,
    })
    req.sibResult = id
    res.json({ id, code, expires, preset: preset({ invitee, login }) })
  })
  router.post('/api/admin/revoke', async (req, res) => {
    check(Number.isSafeInteger(req.body.id))
    await accounts.revoke(req.sibSession, req.body.id)
    res.json({ ok: true })
  })
  router.post('/api/admin/roles', async (req, res) => {
    check(req.body.actor === req.sibActor.id, '登录身份已变化，请刷新页面', 409)
    const id = await accounts.changeRole(req.sibSession, req.body)
    res.json({ id })
    broadcast()
  })
  router.post('/api/admin/member', async (req, res) => {
    const { id, role, projects, base, workspace = false, readOnly, issueRules } = req.body
    await accounts.changeMember(req.sibSession, (members, items, catalog) => {
      const target = members.find((m) => m.id === id)
      check(target && !isAdmin(target) && assignable(role, catalog), '不能更改管理员权限或授予无效角色', 403)
      const allowed = new Set(items.map((p) => p.id))
      if (base !== undefined) {
        check(
          assignable(base?.role, catalog) && (base.workspace === undefined || typeof base.workspace === 'boolean') &&
            Array.isArray(base.projects) &&
            base.projects.every(Number.isSafeInteger) && validLimits(base.readOnly, allowed) &&
            validLimits(base.issueRules, allowed, validIssueRules),
          '原始成员权限不正确',
        )
        const original = new Set(base.projects)
        const current = new Set(target.projects)
        check(
          sameLimits(target.readOnly, base.readOnly) && sameIssueRules(target.issueRules, base.issueRules) &&
            target.role === base.role && !!target.workspace === !!base.workspace && original.size === current.size &&
            [...current].every((project) => original.has(project)),
          '成员权限已变更，请重新载入最新权限',
          409,
          'MEMBER_ACCESS_CHANGED',
        )
      }
      check(typeof workspace === 'boolean' && Array.isArray(projects) &&
        (workspace ? !projects.length : projects.every((p) => allowed.has(p))))
      const scope = workspace ? allowed : new Set(projects)
      check(validLimits(readOnly, scope), '项目读写权限无效')
      check(validLimits(issueRules, scope, validIssueRules), '缺陷操作权限无效')
      // Older clients may omit the field. Never silently widen a retained project's permissions.
      function retained(value) {
        const entries = Object.entries(value ?? {}).filter(([key]) => scope.has(Number(key)))
        return entries.length ? Object.fromEntries(entries) : undefined
      }
      return { id, role, workspace, projects: [...new Set(projects)],
        readOnly: retained(readOnly ?? target.readOnly), issueRules: retained(issueRules ?? target.issueRules) }
    })
    res.json({ ok: true })
    broadcast()
  })
  return { current, currentSession: accounts.current, founder: accounts.founder, confirmPassword }
}
