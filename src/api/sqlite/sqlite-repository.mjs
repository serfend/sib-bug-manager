// @ts-check
/** @import { SqliteRepository } from './repository.js' */
import { DatabaseSync } from 'node:sqlite'
import { migrateIssues } from './issue-migration.mjs'
import { createIssueStorage } from './issue-storage.mjs'
import { sqliteLibrary } from './library.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { readRoleCatalog, resolveRoles } from '../workspace/roles.mjs'
import { readableLibraries, requireLibrary } from '../workspace/library-access.mjs'

/** @param {string} filename @param {(repository: SqliteRepository) => void} [bootstrap] */
export function openSqliteRepository(filename, bootstrap) {
  const db = new DatabaseSync(filename)
  let active = false
  /** @template T @param {() => T} fn @param {boolean} write */
  function run(fn, write) {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    active = true
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      if (db.isTransaction !== false) db.exec('ROLLBACK')
      throw error
    } finally {
      active = false
    }
  }
  /** @type {SqliteRepository['transaction']} */
  const transaction = (fn) => run(fn, true)
  // A multi-query read must see one snapshot. Inside a mutation reuse its lock.
  /** @template T @param {() => T} fn */
  const atomic = (fn, write = false) => active ? fn() : run(fn, write)
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON')
    try {
      db.exec('PRAGMA journal_mode = WAL')
    } catch (error) {
      // Two first opens can race upgrading a shared lock to WAL. On SQLITE_BUSY
      // wait for the other writer via busy_timeout, then retry just the pragma.
      if (!(error instanceof Error) || !('errcode' in error) || error.errcode !== 5) throw error
      db.exec('BEGIN IMMEDIATE; ROLLBACK; PRAGMA journal_mode = WAL')
    }
    return transaction(() => {
      const repository = initialize(db, transaction, atomic)
      bootstrap?.(repository)
      return repository
    })
  } catch (error) {
    db.close()
    throw error
  }
}

/**
 * @param {DatabaseSync} db
 * @param {SqliteRepository['transaction']} transaction
 * @param {<T>(fn: () => T, write?: boolean) => T} atomic
 * @returns {SqliteRepository}
 */
function initialize(db, transaction, atomic) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace (key TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS seen (member INTEGER PRIMARY KEY, time INTEGER NOT NULL);
  `)
  migrateIssues(db)
  const issues = createIssueStorage(db)
  const library = sqliteLibrary(db)
  const hasSessions = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='sessions'")
  const readKey = db.prepare('SELECT data FROM workspace WHERE key=?')
  const writeKey = db.prepare('INSERT OR REPLACE INTO workspace VALUES (?,?)')
  const nextId = db.prepare('SELECT coalesce(max(id),0)+1 AS id FROM issues')
  const readSeen = db.prepare('SELECT time FROM seen WHERE member=?')
  const readAllSeen = db.prepare('SELECT member, time FROM seen')
  const writeSeen = db.prepare(`
    INSERT INTO seen(member,time) VALUES (?,?)
    ON CONFLICT(member) DO UPDATE SET time=max(seen.time,excluded.time)
  `)
  /** @param {string} key */
  function get(key) {
    const data = readKey.get(key)?.data
    if (typeof data !== 'string') throw Error('工作区数据缺失或格式错误')
    return JSON.parse(data)
  }
  /** @type {SqliteRepository['set']} */
  const set = (key, value) => writeKey.run(key, JSON.stringify(value))

  function getRoleCatalog() {
    const data = readKey.get('roleCatalog')?.data
    return typeof data === 'string' ? readRoleCatalog(data) : undefined
  }
  /** @type {SqliteRepository['getMembers']} */
  const getMembers = () => resolveRoles(get('members'), getRoleCatalog())
  /** @type {SqliteRepository['getProjects']} */
  const getProjects = () => get('projects')
  /** @param {number} id @param {string} [session] */
  function requireMember(id, session) {
    const member = getMembers().find((m) => m.id === id)
    check(member, '登录已失效，请重新登录', 401)
    // Local repositories without accounts have no session table.
    if (hasSessions.get()) {
      check(session && db.prepare('SELECT 1 FROM sessions WHERE digest=? AND member=? AND expires>?')
        .get(session, id, Date.now()), '登录已失效，请重新登录', 401)
    } else check(session === undefined, '登录已失效，请重新登录', 401)
    return member
  }
  return {
    db,
    close: () => db.close(),
    transaction,
    get,
    set,
    hasWorkspace() {
      const keys = db.prepare("SELECT count(*) AS n FROM workspace WHERE key IN ('members','projects')")
      if (keys.get()?.n === 2) return true
      if (db.prepare('SELECT 1 FROM workspace').get() || db.prepare('SELECT 1 FROM issues').get() ||
          db.prepare('SELECT 1 FROM library_versions').get()) {
        throw Error('工作区不完整，拒绝重新初始化')
      }
      return false
    },
    getMembers,
    getRoleCatalog,
    requireMember,
    getFounder() {
      if (!hasSessions.get()) return
      const id = db.prepare('SELECT member FROM accounts ORDER BY member LIMIT 1').get()?.member
      return typeof id === 'number' ? id : undefined
    },
    getMemberLogins() {
      if (!hasSessions.get()) return
      const rows = db.prepare('SELECT member,login FROM accounts').all()
      return new Map(rows.map(row => [Number(row.member), String(row.login)]))
    },
    saveMembers: (members) => set('members', members),
    getProjects,
    saveProjects: (projects) => set('projects', projects),
    getFaultCatalog() {
      const data = readKey.get('faultCatalog')?.data
      return typeof data === 'string' ? JSON.parse(data) : undefined
    },
    saveFaultCatalog: (catalog) => set('faultCatalog', catalog),
    getMenuCatalog() {
      const data = readKey.get('menuCatalog')?.data
      return typeof data === 'string' ? JSON.parse(data) : undefined
    },
    saveMenuCatalog: (catalog) => set('menuCatalog', catalog),
    libraryWriter(project, actor, session) {
      requireMember(actor, session)
      return library.writer(project)
    },
    librarySearch: (actor, query, session) => atomic(() => {
      const member = requireMember(actor?.id, session)
      return library.search(readableLibraries(member, getProjects()), query)
    }),
    libraryPage: (actor, query, session) => atomic(() => {
      const member = requireMember(actor?.id, session)
      const project = getProjects().find((p) => p.id === query.project)
      requireLibrary(member, project)
      check(query.revision === undefined || query.revision === (project?.libraryRev ?? 0), '用例库已更新，请刷新后重新导出', 409)
      return library.page(query)
    }),
    getSeen(member) {
      const row = readSeen.get(member)
      return row && Number(row.time)
    },
    listSeen: () => Object.fromEntries(readAllSeen.all().map((row) => [Number(row.member), Number(row.time)])),
    setSeen: (member, time) => writeSeen.run(member, time),
    getIssue: (id) => atomic(() => issues.getIssue(id)),
    listIssues: (projectIds) => atomic(() => issues.listIssues(projectIds)),
    nextIssueId: () => Number(nextId.get()?.id),
    saveIssue: (issue) => atomic(() => issues.saveIssue(issue), true),
    issueChanges: issues.issueChanges,
  }
}
