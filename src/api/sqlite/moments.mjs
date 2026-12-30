import { momentTables, momentTransaction } from '../workspace/moments.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { momentAudienceTable, momentGroupTables, momentHistoryTable } from '../workspace/moment-audience.mjs'
import { friendshipTable } from '../workspace/chat-friends.mjs'
import { chatContactsTable } from '../workspace/chat-contacts.mjs'
import { contactProfileTable } from '../workspace/contact-profiles.mjs'

export function sqliteMoments(store, accounts) {
  const { db } = store
  store.transaction(() => db.exec(momentTables('sqlite') + chatContactsTable + friendshipTable + contactProfileTable +
    momentAudienceTable + momentGroupTables + momentHistoryTable))
  return (input, req) => store.transaction(() => {
    const actor = accounts.current(req)
    check(actor && actor.id === req.sibActor.id, '登录已失效，请重新登录', 401)
    const operation = momentTransaction(input, actor, store.getMembers(), false)
    let step = operation.next()
    while (!step.done) {
      const { sql, params } = step.value
      const values = Object.fromEntries(params.map((value, i) => ['$' + (i + 1), value]))
      step = operation.next(db.prepare(sql).all(values))
    }
    return step.value
  })
}
