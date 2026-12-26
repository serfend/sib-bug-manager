// @ts-check
/** @import { DatabaseSync, SQLOutputValue } from 'node:sqlite' */
/** @import { Issue } from '../../shared/workspace-types.js' */
/** @import { IssueRow, EventRow, WorkspaceRepository } from '../workspace/repository.js' */
/** @typedef {Record<string, SQLOutputValue>} Row */
import { isDeepStrictEqual } from 'node:util'
import { issueCodec } from '../workspace/issue-codec.mjs'

export { issueCodec }

const { issueFields, eventFields, issueFrom, eventFrom, issueExtra, eventExtra } = issueCodec

/**
 * All queries for one aggregate run on the caller's connection and transaction.
 * @param {DatabaseSync} db
 * @returns {Pick<WorkspaceRepository, 'getIssue' | 'saveIssue' | 'listIssues' | 'issueChanges'>}
 */
export function createIssueStorage(db) {
  const selectIssue = `SELECT ${issueFields}, extra FROM issues`
  const byId = db.prepare(`${selectIssue} WHERE id=?`)
  const all = db.prepare(`${selectIssue} ORDER BY id DESC`)
  const scope = 'project IN (SELECT value FROM json_each(?))'
  const scoped = db.prepare(`${selectIssue} WHERE ${scope} ORDER BY id DESC`)
  const upsert = db.prepare(`
    INSERT INTO issues (${issueFields}, extra) VALUES (${issueFields.map(() => '?')}, ?)
    ON CONFLICT(id) DO UPDATE SET
      ${issueFields.slice(1).map((key) => `${key}=excluded.${key}`)}, extra=excluded.extra
  `)
  const addEvent = db.prepare(`
    INSERT INTO issue_history (issue_id, position, ${eventFields}, extra)
    VALUES (?, ?, ${eventFields.map(() => '?')}, ?)
  `)
  const nextPosition = db.prepare(
    'SELECT coalesce(max(position), -1) + 1 AS pos FROM issue_history WHERE issue_id=?',
  )
  const addFollower = db.prepare('INSERT INTO issue_followers (issue_id, position, member) VALUES (?,?,?)')
  const addTag = db.prepare('INSERT INTO issue_tags (issue_id, position, tag) VALUES (?,?,?)')

  /**
   * @template {'history' | 'followers' | 'tags'} K
   * @param {K} name
   * @param {(row: Row) => Issue[K][number]} decode
   * @param {(id: number, position: number, value: Issue[K][number]) => void} insert
   */
  function relation(name, decode, insert) {
    const table = 'issue_' + name
    const select = `SELECT * FROM ${table}`
    return {
      name, decode,
      /** @param {Issue} issue @param {Row} row */
      append(issue, row) {
        /** @type {Array<Issue[K][number]>} */
        const values = issue[name]
        values.push(decode(row))
      },
      /** @param {Issue} issue @param {number} position */
      insertAt(issue, position, index = position) {
        insert(issue.id, position, issue[name][index])
      },
      one: db.prepare(`${select} WHERE issue_id=? ORDER BY position`),
      all: db.prepare(`${select} ORDER BY issue_id, position`),
      scoped: db.prepare(`${select} WHERE issue_id IN (SELECT id FROM issues WHERE ${scope})
                          ORDER BY issue_id, position`),
      trim: db.prepare(`DELETE FROM ${table} WHERE issue_id=? AND position>=?`),
    }
  }
  const relations = [
    relation('history', (row) => eventFrom(/** @type {EventRow} */ (row)), (id, pos, event) => {
      addEvent.run(id, pos, ...eventFields.map((key) => event[key] ?? null), eventExtra(event))
    }),
    relation('followers', (row) => Number(row.member), (id, pos, member) => addFollower.run(id, pos, member)),
    relation('tags', (row) => Number(row.tag), (id, pos, tag) => addTag.run(id, pos, tag)),
  ]

  /** @param {number} id @param {boolean} changesOnly */
  function read(id, changesOnly) {
    const row = byId.get(id)
    if (!row) return undefined
    const issue = issueFrom(/** @type {IssueRow} */ (row))
    for (const rel of relations) {
      if (changesOnly && rel.name === 'history') continue
      for (const item of rel.one.iterate(id)) rel.append(issue, item)
    }
    return issue
  }

  /** @param {number[]} [projectIds] */
  function listIssues(projectIds) {
    if (projectIds?.length === 0) return []
    const params = projectIds ? [JSON.stringify(projectIds)] : []
    /** @type {Map<number, Issue>} */
    const issues = new Map()
    for (const row of (projectIds ? scoped : all).iterate(...params)) {
      const issue = issueFrom(/** @type {IssueRow} */ (row))
      issues.set(issue.id, issue)
    }
    for (const rel of relations) {
      for (const item of (projectIds ? rel.scoped : rel.all).iterate(...params)) {
        const issue = issues.get(Number(item.issue_id))
        if (!issue) throw Error('SQLite: 缺陷关联数据不完整')
        rel.append(issue, item)
      }
    }
    return [...issues.values()]
  }

  /** @param {Issue} issue @param {boolean} changesOnly */
  function write(issue, changesOnly) {
    const { id } = issue
    if (!Number.isSafeInteger(id)) throw new TypeError('Invalid issue.id')
    const result = upsert.run(...issueFields.map((key) => issue[key]), issueExtra(issue))
    for (const rel of relations) {
      const values = issue[rel.name]
      if (!Array.isArray(values)) throw new TypeError(`Invalid issue.${rel.name}`)
      if (changesOnly && rel.name === 'history') {
        if (values.length) {
          const start = Number(nextPosition.get(id)?.pos)
          for (let i = 0; i < values.length; i++) rel.insertAt(issue, start + i, i)
        }
        continue
      }
      // A full save (including attachments) need only replace the changed suffix.
      let pos = 0
      let trim = false
      for (const item of rel.one.iterate(id)) {
        if (item.position !== pos || !isDeepStrictEqual(rel.decode(item), values[pos])) {
          trim = true
          break
        }
        pos++
      }
      if (trim) rel.trim.run(id, pos)
      for (; pos < values.length; pos++) rel.insertAt(issue, pos)
    }
    return result
  }

  return {
    getIssue: (id) => read(id, false),
    listIssues,
    saveIssue: (issue) => write(issue, false),
    // Only for edit/comment/watch in a single write transaction. Here history
    // is a buffer of pending events, not a replacement for the persisted log.
    issueChanges: {
      getIssue: (id) => read(id, true),
      saveIssue: (issue) => write(issue, true),
    },
  }
}
