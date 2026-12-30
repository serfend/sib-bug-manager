import { requireSession, teamWriter } from './team.mjs'
import { checkToolAccess, checkToolVersion, toolChange, toolInsert, toolList } from '../workspace/team-tools.mjs'

export function postgresTools(db) {
  const write = teamWriter(db)
  return (input, req) => {
    async function perform(tx) {
      const actor = await requireSession(tx, req.sibSession)
      checkToolAccess(actor, input)
      if (!input.writing) {
        if (!input.id) return tx.all(toolList)
        return checkToolVersion(await tx.one('SELECT filename,rev,data FROM team_tools WHERE id=$1', [input.id]), input)
      }
      // Serialize quota and title checks across writers, without blocking downloads.
      await tx.query('LOCK TABLE team_tools IN SHARE ROW EXCLUSIVE MODE')
      const change = toolChange(actor, input, await tx.all(toolList))
      if (!change) {
        await tx.query('DELETE FROM team_tools WHERE id=$1', [input.id])
        return
      }
      if (input.id) await tx.query(
        'UPDATE team_tools SET title=$1,version=$2,description=$3,filename=$4,size=$5,publisher=$6,updated=$7,data=coalesce($8,data),url=$9,rev=$10 WHERE id=$11',
        change.values)
      else await tx.query(toolInsert + ' VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', change.values)
      return change.tool
    }
    return input.writing ? write(perform, { changed: false }) : db.read(perform)
  }
}
