// @ts-check
/** @import { Friendship, FriendAction } from '../../shared/chat-types.js' */
import { randomUUID } from 'node:crypto'
import { check } from './workspace-rules.mjs'

// One relationship per workspace pair, even when the two requests use different projects.
export const friendshipTable = `
  CREATE TABLE IF NOT EXISTS chat_friends (
    first_id integer NOT NULL, second_id integer NOT NULL, requester integer NOT NULL,
    token text NOT NULL, accepted integer NOT NULL DEFAULT 0 CHECK(accepted IN (0,1)),
    PRIMARY KEY(first_id,second_id), CHECK(first_id < second_id),
    CHECK(requester IN (first_id,second_id))
  );
  CREATE INDEX IF NOT EXISTS friends_by_second ON chat_friends(second_id);`

/** @template T @typedef {Generator<{sql:string,params:(string|number)[]},T,unknown[]>} Operation */
/** @param {number} actor @param {Set<number>} active @returns {Operation<Friendship[]>} */
export function* friendships(actor, active) {
  const rows = /** @type {{member:number,requester:number,accepted:number,token:string}[]} */ (yield {
    sql: `SELECT CASE WHEN first_id=$1 THEN second_id ELSE first_id END AS member,requester,accepted,token
      FROM chat_friends WHERE first_id=$1 OR second_id=$1`, params: [actor],
  })
  return rows.filter(row => active.has(row.member)).map(({ member, requester, accepted, token }) => ({
    member, token, state: accepted ? 'accepted' : requester === actor ? 'outgoing' : 'incoming',
  }))
}

/** @param {{actor:number,member:number,kind:FriendAction,token?:string}} input @param {Set<number>} active
 * @returns {Operation<{value:Friendship[],notify:number[],moments?:number[]}>} */
export function* changeFriend({ actor, member, kind, token }, active) {
  check(member !== actor && active.has(member), '请选择其他有效的项目成员')
  const pair = [Math.min(actor, member), Math.max(actor, member)]
  const conflict = '好友状态已变更，请刷新后重试'
  if (kind === 'request') {
    const rows = yield {
      sql: `INSERT INTO chat_friends(first_id,second_id,requester,token) VALUES ($1,$2,$3,$4)
        ON CONFLICT DO NOTHING RETURNING token`, params: [...pair, actor, randomUUID()],
    }
    check(rows.length, conflict, 409)
  } else {
    check(token && ['accept', 'decline', 'cancel', 'remove'].includes(kind), '好友操作无效')
    const mutation = kind === 'accept' ? 'UPDATE chat_friends SET accepted=1' : 'DELETE FROM chat_friends'
    const pending = kind !== 'remove'
    const rows = yield {
      sql: `${mutation} WHERE first_id=$1 AND second_id=$2 AND token=$3 AND ${pending
        ? 'accepted=0 AND requester=$4' : 'accepted=1'} RETURNING token`,
      params: [...pair, token, ...pending ? [kind === 'cancel' ? actor : member] : []],
    }
    check(rows.length, conflict, 409)
  }
  const notify = [actor, member]
  return { value: yield* friendships(actor, active), notify,
    ...((kind === 'accept' || kind === 'remove') && { moments: notify }) }
}
