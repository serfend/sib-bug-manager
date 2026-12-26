// @ts-check
/** @import { SqliteRepository } from './repository.js' */
import { DatabaseSync } from 'node:sqlite'
import { migrateIssues } from './issue-migration.mjs'
import { createIssueStorage } from './issue-storage.mjs'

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

  return {
    db,
    close: () => db.close(),
    transaction,
    get,
    set,
    hasWorkspace() {
      const keys = db.prepare("SELECT count(*) AS n FROM workspace WHERE key IN ('members','projects')")
      if (keys.get()?.n === 2) return true
      if (db.prepare('SELECT 1 FROM workspace').get() || db.prepare('SELECT 1 FROM issues').get()) {
        throw Error('工作区不完整，拒绝重新初始化')
      }
      return false
    },
    getMembers: () => get('members'),
    saveMembers: (members) => set('members', members),
    getProjects: () => get('projects'),
    saveProjects: (projects) => set('projects', projects),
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
