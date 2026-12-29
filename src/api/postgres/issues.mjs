// @ts-check
/** @import { Activity, Issue, Member } from '../../shared/workspace-types.js' */
/** @import { IssueRelations, IssueRow, Mutation } from '../workspace/repository.js' */
/** @import { Transaction } from './transaction.js' */
import { hasWorkspaceAccess } from '../../shared/permissions.mjs'
import { issueCodec } from '../workspace/issue-codec.mjs'

const { issueFields, eventFields, issueFrom, eventFrom, issueExtra, eventExtra } = issueCodec
const rowFields = [...issueFields, 'extra']
const eventColumns = eventFields.map((key) => '"' + key + '"').join(',')
// The codec also retains the original in extra when UTF-8 text cannot represent it.
/** @param {number | string | undefined} v */
const value = (v) => typeof v === 'string' ? v.replaceAll('\0', '').toWellFormed() : v ?? null

/**
 * @param {Transaction} tx
 * @param {Member} actor
 * @param {{ ids?: number[]; before?: number; limit?: number; lock?: boolean }} [options]
 * @returns {Promise<Issue[]>}
 */
export async function loadIssues(tx, actor, { ids, before, limit, lock = false } = {}) {
  if (ids?.length === 0) return []
  const params = []
  const where = []
  if (!hasWorkspaceAccess(actor)) where.push('project=ANY($' + params.push(actor.projects) + '::int[])')
  if (ids) where.push('id=ANY($' + params.push(ids) + '::bigint[])')
  if (before) where.push('id<$' + params.push(before))
  /** @type {IssueRow[]} */
  const rows = await tx.all('SELECT * FROM issues' +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY id DESC' +
    (limit ? ' LIMIT $' + params.push(limit) : '') + (lock ? ' FOR UPDATE' : ''), params)
  if (!rows.length) return []
  const byId = new Map(rows.map((row) => [row.id, issueFrom(row)]))
  const keys = [...byId.keys()]
  /**
   * @template {keyof IssueRelations} K
   * @param {K} table
   * @returns {Promise<Array<IssueRelations[K] & { issue_id: number }>>}
   */
  const children = (table) => tx.all('SELECT * FROM ' + table +
    ' WHERE issue_id=ANY($1::bigint[]) ORDER BY issue_id,position', [keys])
  /** @param {number} id */
  function parent(id) {
    const issue = byId.get(id)
    if (!issue) throw Error('PostgreSQL: 缺陷关联数据不完整')
    return issue
  }
  for (const row of await children('issue_tags')) parent(row.issue_id).tags.push(row.tag)
  for (const row of await children('issue_followers')) parent(row.issue_id).followers.push(row.member)
  // Writers append pending events. Never fetch or replace the previous history.
  if (!lock) {
    for (const row of await children('issue_history')) parent(row.issue_id).history.push(eventFrom(row))
  }
  return [...byId.values()]
}

/** @param {Transaction} tx @param {number} id @param {Activity[]} history */
export async function appendHistory(tx, id, history) {
  // Every writer holds the parent row lock until commit.
  for (const event of history) {
    await tx.query(`INSERT INTO issue_history(issue_id,position,${eventColumns},extra)
      SELECT $1, coalesce(max(position),-1)+1, $2,$3,$4,$5,$6,$7,$8,$9
      FROM issue_history WHERE issue_id=$1`,
      [id, ...eventFields.map((key) => value(event[key])), eventExtra(event)])
  }
}

/**
 * @param {Transaction} tx
 * @param {'issue_tags' | 'issue_followers'} table
 * @param {'tag' | 'member'} field
 * @param {number} id
 * @param {number[]} items
 * @param {boolean} create
 */
async function replaceList(tx, table, field, id, items, create) {
  if (!create) await tx.query('DELETE FROM ' + table + ' WHERE issue_id=$1', [id])
  if (items.length) {
    await tx.query(`INSERT INTO ${table}(issue_id,position,${field})
      SELECT $1, n-1, item FROM unnest($2::int[]) WITH ORDINALITY AS items(item,n)`, [id, items])
  }
}

/** @param {Transaction} tx @param {Issue} issue @param {Mutation} input */
export async function saveChanges(tx, issue, input) {
  const { id, tags, followers, history } = issue
  const create = input.kind === 'create'
  if (create || input.kind === 'edit' || input.kind === 'duplicate' || input.kind === 'archivePlan') {
    const params = [...issueFields.map((key) => value(issue[key])), issueExtra(issue)]
    if (create) {
      await tx.query(`INSERT INTO issues(${rowFields}) VALUES (${params.map((_, i) => '$' + (i + 1))})`, params)
    } else {
      const fields = rowFields.slice(1).map((key, i) => key + '=$' + (i + 2))
      await tx.query(`UPDATE issues SET ${fields} WHERE id=$1`, params)
    }
  } else if (input.kind === 'comment') {
    await tx.query('UPDATE issues SET updated=$2 WHERE id=$1', [id, issue.updated])
  }
  if (create || (input.kind === 'edit' && input.fields.tags)) {
    await replaceList(tx, 'issue_tags', 'tag', id, tags, create)
  }
  if (create || input.kind === 'watch') {
    await replaceList(tx, 'issue_followers', 'member', id, followers, create)
  }
  await appendHistory(tx, id, history)
}
