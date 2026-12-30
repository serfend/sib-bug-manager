import {
  checkToolAccess, checkToolVersion, toolChange, toolInsert, toolList, toolsTable,
} from '../workspace/team-tools.mjs'

export function sqliteTools(store, accounts) {
  const { db } = store
  db.exec(toolsTable)
  const list = db.prepare(toolList)
  const get = db.prepare('SELECT filename,rev,data FROM team_tools WHERE id=?')
  const insert = db.prepare(toolInsert + ' VALUES (?,?,?,?,?,?,?,?,?,?)')
  const update = db.prepare('UPDATE team_tools SET title=?,version=?,description=?,filename=?,size=?,publisher=?,updated=?,data=coalesce(?,data),rev=? WHERE id=?')
  const remove = db.prepare('DELETE FROM team_tools WHERE id=?')
  return (input, req) => {
    if (!input.writing) {
      if (!input.id) return list.all()
      return checkToolVersion(get.get(input.id), input)
    }
    return store.transaction(() => {
      const actor = accounts.current(req)
      checkToolAccess(actor, input)
      const change = toolChange(actor, input, list.all())
      if (!change) {
        remove.run(input.id)
        return
      }
      const { values, tool } = change
      const statement = input.id ? update : insert
      statement.run(...values)
      return tool
    })
  }
}
