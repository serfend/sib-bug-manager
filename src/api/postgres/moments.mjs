import { momentPeers, momentTransaction } from '../workspace/moments.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { requireSession, teamWriter } from './team.mjs'

export function postgresMoments(db) {
  const write = teamWriter(db)
  return (input, req) => {
    async function run(tx) {
      const actor = await requireSession(tx, req.sibSession)
      check(actor.id === req.sibActor.id, '登录身份已变化，请刷新页面', 409)
      const members = await tx.all(`SELECT m.id,m.role,m.workspace,
        ARRAY(SELECT project FROM member_projects WHERE member=m.id) AS projects FROM members m`)
      const operation = momentTransaction(input, actor.id, momentPeers(actor, members), true)
      let step = operation.next()
      while (!step.done) {
        const { sql, params } = step.value
        step = operation.next(await tx.all(sql, params))
      }
      return step.value
    }
    return input.writing ? write(run, { changed: false }) : db.read(run)
  }
}
