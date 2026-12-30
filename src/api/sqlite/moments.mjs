import { momentPeers, momentTables, momentTransaction } from '../workspace/moments.mjs'
import { check } from '../workspace/workspace-rules.mjs'

export function sqliteMoments(store, accounts) {
  const { db } = store
  store.transaction(() => db.exec(momentTables('sqlite')))
  return (input, req) => store.transaction(() => {
    const actor = accounts.current(req)
    check(actor && actor.id === req.sibActor.id, '登录已失效，请重新登录', 401)
    const peers = momentPeers(actor, store.getMembers())
    const operation = momentTransaction(input, actor.id, peers, false)
    let step = operation.next()
    while (!step.done) {
      const { sql, params } = step.value
      const values = Object.fromEntries(params.map((value, i) => ['$' + (i + 1), value]))
      step = operation.next(db.prepare(sql).all(values))
    }
    return step.value
  })
}
