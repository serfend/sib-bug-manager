// @ts-check
/** @import { Issue, Activity } from '../../shared/workspace-types.js' */
/** @import { IssueColumns, IssueRow, EventColumns, EventRow } from './repository.js' */
/** @type {(keyof IssueColumns)[]} */
const issueFields = [
  'id', 'project', 'title', 'description', 'owner', 'reporter', 'state', 'priority',
  'module', 'version', 'environment', 'created', 'updated', 'rev',
]
/** @type {(keyof EventColumns)[]} */
const eventFields = ['user', 'time', 'action', 'text', 'assignedTo', 'fromState', 'toState']
const knownIssue = new Set([...issueFields, 'history', 'followers', 'tags'])
const knownEvent = new Set(eventFields)

// Preserve extensions, explicit null (as distinct from absent), and strings that
// cannot round-trip through node:sqlite's UTF-8 / NUL-terminated text reader.
/** @param {Issue | Activity} record @param {ReadonlySet<string>} known */
function extraFields(record, known) {
  const extra = Object.entries(record).filter(([key, value]) =>
    !known.has(key) || value === null ||
    (typeof value === 'string' && (value.includes('\0') || !value.isWellFormed())),
  )
  return extra.length ? JSON.stringify(Object.fromEntries(extra)) : null
}

/** @param {IssueRow} row @returns {Issue} */
function issueFrom({ extra, ...fields }) {
  return { ...fields, ...extensions(extra), history: [], followers: [], tags: [] }
}

/** @param {string | null} extra @returns {Record<string, unknown> | undefined} */
function extensions(extra) {
  return extra ? JSON.parse(extra) : undefined
}

/** @param {EventRow} row @returns {Activity} */
function eventFrom(row) {
  /** @type {Record<string, unknown>} */
  const event = {}
  for (const key of eventFields) if (row[key] !== null) event[key] = row[key]
  return { user: row.user, time: row.time, ...event, ...extensions(row.extra) }
}

// Shared relational mapping; both stores must preserve extensions and absent fields.
export const issueCodec = {
  issueFields, eventFields, issueFrom, eventFrom,
  issueExtra: (/** @type {Issue} */ issue) => extraFields(issue, knownIssue),
  eventExtra: (/** @type {Activity} */ event) => extraFields(event, knownEvent),
}
