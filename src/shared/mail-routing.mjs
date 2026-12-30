// @ts-check
import { isCodeScene, sceneNames } from './mail-policies.mjs'

/** @import { MailScene } from './mail-policies.mjs' */
/** @typedef {{host:string, port:number, secure:boolean, user:string, from:string, senderName:string}} SmtpFields */
/** @typedef {SmtpFields & {id:string, name:string, enabled:boolean}} NamedAccount */
/** @typedef {NamedAccount & {hasPassword?: boolean, password?: string}} MailAccount */
/** @typedef {{id:string, name:string, members:string[]}} MailPool */
/** @typedef {'default' | 'reminders' | 'codes' | MailScene} RouteScope */
/**
 * @template {NamedAccount} [Account=MailAccount]
 * @typedef {{primaryEnabled:boolean, accounts:Account[], pools:MailPool[], routes:Partial<Record<RouteScope,string>>}} MailRouting
 */

export const primaryId = 'primary'
export const accountLimit = 12
export const poolLimit = 12
export const scopeNames = { default: '系统默认', reminders: '业务提醒', codes: '账号安全', ...sceneNames }
/** @type {MailRouting} */
export const defaultRouting = { primaryEnabled: true, accounts: [], pools: [], routes: {} }

/** @param {RouteScope} scope @returns {RouteScope} */
export function parentScope(scope) {
  if (scope === 'default' || scope === 'reminders' || scope === 'codes') return 'default'
  return isCodeScene(scope) ? 'codes' : 'reminders'
}

/** @param {MailRouting} routing @param {RouteScope} [scope] @returns {string} */
export function routeTarget({ routes }, scope = 'default') {
  return routes[scope] || routes[parentScope(scope)] || routes.default || primaryId
}

/** @param {MailRouting} routing @param {string} target */
export function routeMembers(routing, target) {
  return routing.pools.find(pool => pool.id === target)?.members ?? [target]
}

/** @param {MailRouting} routing @param {string} id */
export function accountEnabled(routing, id) {
  return id === primaryId ? routing.primaryEnabled : !!routing.accounts.find(account => account.id === id)?.enabled
}

/** @param {MailRouting} routing @param {string} target */
export function activeMembers(routing, target) {
  return routeMembers(routing, target).filter(id => accountEnabled(routing, id))
}

/** @param {MailRouting} routing @param {string} id */
export function routeName(routing, id) {
  return id === primaryId ? '主账号' : routing.accounts.find(account => account.id === id)?.name ??
    routing.pools.find(pool => pool.id === id)?.name ?? '未知通道'
}

/** @param {MailRouting} routing @param {string} id */
export function usedBy(routing, id) {
  const scopes = /** @type {RouteScope[]} */ (Object.keys(routing.routes))
  const uses = scopes.filter(scope => routing.routes[scope] === id).map(scope => scopeNames[scope])
  if (id === primaryId && !routing.routes.default) uses.unshift(scopeNames.default)
  return [...uses, ...routing.pools.filter(pool => pool.members.includes(id)).map(pool => pool.name)]
}

/** @param {unknown} name */
function validName(name) {
  return typeof name === 'string' && !!name && name.length <= 32 && name === name.trim() && !/[\x00-\x1f\x7f]/.test(name)
}

// Pools contain account IDs only; routing never traverses an arbitrary graph.
/** @param {MailRouting} routing */
export function routingError(routing) {
  if (!routing || typeof routing.primaryEnabled !== 'boolean' || !Array.isArray(routing.accounts) ||
    !Array.isArray(routing.pools) || !routing.routes || typeof routing.routes !== 'object' || Array.isArray(routing.routes) ||
    routing.accounts.length >= accountLimit || routing.pools.length > poolLimit) return '发信账号或账号池配置无效'
  const ids = new Set([primaryId])
  const names = new Set(['主账号'])
  for (const account of routing.accounts) {
    if (!account || typeof account.id !== 'string' || !/^a-[a-z0-9-]{1,48}$/.test(account.id) || ids.has(account.id) ||
      !validName(account.name) || typeof account.enabled !== 'boolean') return '发信账号配置无效'
    if (names.has(account.name)) return '账号或账号池名称已存在'
    ids.add(account.id)
    names.add(account.name)
  }
  const targets = new Set(ids)
  for (const pool of routing.pools) {
    if (!pool || typeof pool.id !== 'string' || !/^p-[a-z0-9-]{1,48}$/.test(pool.id) || targets.has(pool.id) ||
      !validName(pool.name) || !Array.isArray(pool.members) || !pool.members.length ||
      new Set(pool.members).size !== pool.members.length || pool.members.some(id => !ids.has(id))) return '账号池成员无效或重复'
    if (names.has(pool.name)) return '账号或账号池名称已存在'
    targets.add(pool.id)
    names.add(pool.name)
  }
  for (const [scope, id] of Object.entries(routing.routes)) {
    if (!Object.hasOwn(scopeNames, scope) || !targets.has(id)) return '发信路由指定了不存在的账号或账号池'
  }
  for (const scope of /** @type {RouteScope[]} */ (Object.keys(scopeNames))) {
    if (!activeMembers(routing, routeTarget(routing, scope)).length) return scopeNames[scope] + '没有启用的发信账号'
  }
  return ''
}
