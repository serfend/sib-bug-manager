// @ts-check
/** @import { ChatInput } from '../workspace/chat.mjs' */
/** @import { Transaction } from './transaction.js' */
import { chatTransaction, checkChatAccess } from '../workspace/chat.mjs'
import { roles } from '../../shared/permissions.mjs'
import { founder, members, requireSession, teamWriter } from './team.mjs'

/** @param {Awaited<ReturnType<typeof import('./connection.mjs').openPostgres>>} db */
export function postgresChat(db) {
  const write = teamWriter(db)
  /** @param {ChatInput} input @param {{sibSession:string}} req */
  return (input, req) => {
    const writing = !['history', 'changes', 'file', 'forwarded', 'list', 'contacts', 'assistStatus'].includes(input.action)
    /** @param {Transaction} tx */
    async function run(tx) {
      const actor = await requireSession(tx, req.sibSession)
      checkChatAccess(actor, input, !!await tx.one('SELECT 1 FROM projects WHERE id=$1', [input.project]))
      // Ensure IDs in a room also follow commit order, including concurrent retries.
      if (input.action === 'groupPolicies') {
        // Take the same locks and order as sends and forwards, in one round trip.
        const rooms = input.changes.map(change => change.id).sort().map(id => input.project + ':' + id)
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended(room,0)) FROM unnest($1::text[]) AS t(room)', [rooms])
      } else if (writing && 'room' in input && input.room) {
        const rooms = [input.room]
        if (input.action === 'send' && input.forward && input.forward.source !== input.room) rooms.push(input.forward.source)
        // Concurrent forwards in opposite directions must take both locks in the same order.
        for (const room of rooms.sort()) {
          await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [input.project + ':' + room])
        }
      }
      /** @type {{id:number}[]} */
      const active = input.action === 'presence' ? [] : await tx.all(`SELECT m.id FROM members m JOIN accounts a ON a.member=m.id
        WHERE NOT a.disabled AND (m.workspace OR m.role=$1 OR EXISTS (
          SELECT 1 FROM member_projects p WHERE p.member=m.id AND p.project=$2)) ORDER BY m.id`,
      [roles[0], input.project])
      const managing = ['manage', 'members', 'profile'].includes(input.action)
      const projectOwner = managing || ['list', 'inbox', 'announcement', 'groupPolicies'].includes(input.action) ? await founder(tx) : undefined
      const sharingPerson = input.action === 'send' && input.card && input.card.kind !== 'group'
      const assisting = input.action === 'assist' || input.action === 'assistStatus' ||
        (input.action === 'send' && input.share !== undefined)
      const directory = managing || sharingPerson || assisting ? await members(tx) : [actor]
      const operation = chatTransaction(input, active.map((m) => m.id), projectOwner, directory, 'postgres')
      let step = operation.next()
      while (!step.done) {
        const { sql, params } = step.value
        step = operation.next(await tx.all(sql, params))
      }
      return step.value
    }
    return writing ? write(run, { changed: false }) : db.read(run)
  }
}
