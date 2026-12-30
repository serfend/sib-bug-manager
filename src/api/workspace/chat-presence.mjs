// @ts-check
/** @import { ChatPresence, PresenceMode } from '../../shared/chat-types.js' */
import { heartbeatEvery, idleAfter } from '../../shared/chat-presence.mjs'

// Background tabs may be throttled to one timer per minute. A missing client
// expires independently of the user's chosen, account-wide availability.
const lease = heartbeatEvery * 3 + 5000
export const presenceTables = `
  CREATE TABLE IF NOT EXISTS chat_availability (
    member integer PRIMARY KEY, mode text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chat_presence (
    digest text NOT NULL REFERENCES sessions(digest) ON DELETE CASCADE,
    client text NOT NULL, seen bigint NOT NULL, last_input bigint NOT NULL,
    PRIMARY KEY(digest,client)
  );
  CREATE INDEX IF NOT EXISTS chat_presence_seen ON chat_presence(seen);`

/** @template T @typedef {Generator<{sql:string,params:(string|number)[]},T,unknown[]>} Operation */
/** @param {number} actor @param {Set<number>} active @returns {Operation<ChatPresence>} */
export function* readPresence(actor, active) {
  const now = Date.now()
  const rows = /** @type {{member:number,mode:PresenceMode|null,last_input:number|null}[]} */ (yield {
    sql: `SELECT s.member,a.mode,max(p.last_input) AS last_input
      FROM chat_presence p JOIN sessions s ON s.digest=p.digest
      LEFT JOIN chat_availability a ON a.member=s.member
      WHERE p.seen>$1 AND s.expires>$2 AND NOT EXISTS (
        SELECT 1 FROM chat_contact_profiles c WHERE c.blocked=1 AND
          ((c.owner=$3 AND c.member=s.member) OR (c.owner=s.member AND c.member=$3)))
      GROUP BY s.member,a.mode
      UNION ALL SELECT member,mode,NULL FROM chat_availability WHERE member=$3`,
    params: [now - lease, now, actor],
  })
  /** @type {ChatPresence} */
  const presence = { mode: 'online', members: {} }
  for (const row of rows) {
    if (!active.has(row.member)) continue
    const mode = row.mode ?? 'online'
    if (row.member === actor) presence.mode = mode
    // Hidden and disconnected peers have identical representations. Never
    // expose session IDs, device counts, or activity times to another user.
    if (row.last_input !== null && mode !== 'invisible')
      presence.members[row.member] = now - row.last_input >= idleAfter ? 'away' : mode
  }
  return presence
}

/** @param {Extract<import('./chat.mjs').ChatInput,{action:'presence'}>} input
 * @returns {Operation<{value:{changed:boolean},notify?:null}>} */
export function* updatePresence({ actor, digest, client, idle, mode, leave }) {
  const now = Date.now()
  const [previous] = /** @type {{seen:number|null,last_input:number|null,mode:PresenceMode|null}[]} */ (yield {
    sql: `SELECT p.seen,p.last_input,a.mode FROM sessions s
      LEFT JOIN chat_presence p ON p.digest=s.digest AND p.client=$2
      LEFT JOIN chat_availability a ON a.member=s.member WHERE s.digest=$1 AND s.member=$3`,
    params: [digest, client, actor],
  })
  if (leave) {
    yield { sql: 'DELETE FROM chat_presence WHERE digest=$1 AND client=$2', params: [digest, client] }
  } else {
    if (!previous?.seen) yield { sql: 'DELETE FROM chat_presence WHERE seen<=$1', params: [now - lease] }
    yield {
      sql: `INSERT INTO chat_presence(digest,client,seen,last_input) VALUES ($1,$2,$3,$4)
        ON CONFLICT(digest,client) DO UPDATE SET seen=excluded.seen,last_input=excluded.last_input`,
      params: [digest, client, now, now - idle],
    }
    if (mode) yield {
      sql: `INSERT INTO chat_availability(member,mode) VALUES ($1,$2)
        ON CONFLICT(member) DO UPDATE SET mode=excluded.mode`,
      params: [actor, mode],
    }
  }
  const prior = previous?.mode ?? 'online'
  const wasHere = previous?.seen != null && previous.seen > now - lease
  const wasIdle = previous?.last_input != null && previous.seen != null && previous.seen - previous.last_input >= idleAfter
  const changed = mode !== undefined && mode !== prior || prior !== 'invisible' &&
    (leave ? wasHere : !wasHere || wasIdle !== (idle >= idleAfter))
  return { value: { changed }, ...(changed && { notify: null }) }
}
