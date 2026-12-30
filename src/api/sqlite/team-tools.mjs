import {
  checkToolAccess, checkToolVersion, toolChange, toolInsert, toolList, toolSourceCheck,
} from '../workspace/team-tools.mjs'

export function sqliteTools(store, accounts) {
  const { db } = store
  store.transaction(() => {
    const columns = db.prepare('PRAGMA table_info(team_tools)').all()
    if (columns.some(column => column.name === 'url')) return
    // SQLite cannot replace the old size > 0 constraint in place.
    if (columns.length) db.exec('ALTER TABLE team_tools RENAME TO team_tools_files')
    db.exec(`CREATE TABLE team_tools (
      id text PRIMARY KEY, rev integer NOT NULL, title text NOT NULL,
      version text NOT NULL, description text NOT NULL, filename text NOT NULL,
      size integer NOT NULL, publisher text NOT NULL, updated bigint NOT NULL,
      data bytea NOT NULL, url text NOT NULL DEFAULT '', ${toolSourceCheck}
    )`)
    if (columns.length) db.exec(`
      INSERT INTO team_tools (id,rev,title,version,description,filename,size,publisher,updated,data)
        SELECT id,rev,title,version,description,filename,size,publisher,updated,data FROM team_tools_files;
      DROP TABLE team_tools_files;
    `)
  })
  const list = db.prepare(toolList)
  const get = db.prepare('SELECT filename,rev,data FROM team_tools WHERE id=?')
  const insert = db.prepare(toolInsert + ' VALUES (?,?,?,?,?,?,?,?,?,?,?)')
  const update = db.prepare('UPDATE team_tools SET title=?,version=?,description=?,filename=?,size=?,publisher=?,updated=?,data=coalesce(?,data),url=?,rev=? WHERE id=?')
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
