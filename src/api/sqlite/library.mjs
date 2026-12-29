// @ts-check
/** @import { DatabaseSync } from 'node:sqlite' */
/** @import { LibraryPage, LibraryQuery, LibrarySearch } from '../../shared/workspace-types.js' */
/** @import { WorkspaceWriter } from '../workspace/repository.js' */
import { libraryResults, searchTerms } from '../workspace/library-access.mjs'

/** @param {DatabaseSync} db */
export function sqliteLibrary(db) {
  // Only the searchable head moves. Historical JSON never participates in a list scan.
  db.exec(`
    CREATE TABLE IF NOT EXISTS library_versions (
      project INTEGER NOT NULL, id INTEGER NOT NULL, version INTEGER NOT NULL CHECK (version > 0),
      data TEXT NOT NULL, PRIMARY KEY (project, id, version)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS library_cases (
      project INTEGER NOT NULL, id INTEGER NOT NULL, version INTEGER NOT NULL,
      code TEXT NOT NULL, title TEXT NOT NULL, module TEXT NOT NULL,
      PRIMARY KEY (project, id), UNIQUE (project, code),
      FOREIGN KEY (project, id, version) REFERENCES library_versions(project, id, version)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS library_module ON library_cases(project, module, id DESC);
  `)
  const current = 'FROM library_cases c JOIN library_versions v USING (project,id,version)'
  const latest = db.prepare(`SELECT v.data ${current} WHERE c.project=? AND c.id=?`)
  const byCode = db.prepare(`SELECT v.data ${current} WHERE c.project=? AND c.code=?`)
  const insert = db.prepare('INSERT INTO library_versions(project,id,version,data) VALUES (?,?,?,?)')
  const head = db.prepare(`
    INSERT INTO library_cases(project,id,version,code,title,module) VALUES (?,?,?,?,?,?)
    ON CONFLICT (project,id) DO UPDATE SET
      version=excluded.version, title=excluded.title, module=excluded.module
  `)
  const modules = db.prepare("SELECT DISTINCT module FROM library_cases WHERE project=? AND module<>'' ORDER BY module")

  /** @param {number} project @returns {NonNullable<WorkspaceWriter['library']>} */
  function writer(project) {
    return {
      latest(id) {
        const row = latest.get(project, id)
        return row && JSON.parse(String(row.data))
      },
      byCode(code) {
        const row = byCode.get(project, code.trim().toLowerCase())
        return row && JSON.parse(String(row.data))
      },
      append(item) {
        insert.run(project, item.id, item.version, JSON.stringify(item))
        head.run(project, item.id, item.version, item.code.trim().toLowerCase(), item.title.toLowerCase(), item.module)
      },
    }
  }

  /** @param {LibraryQuery} query @returns {LibraryPage} */
  function page({ project, id, q, module, children, page, size }) {
    /** @type {(string | number)[]} */
    const params = [project]
    let from = 'FROM library_cases c'
    let where = 'WHERE c.project=?'
    let order = 'c.id DESC'
    if (id !== undefined) {
      from = 'FROM library_versions v'
      where = 'WHERE v.project=? AND v.id=?'
      order = 'v.version DESC'
      params.push(id)
    } else {
      if (q) {
        const term = q.trim().toLowerCase()
        where += ' AND (instr(c.code,?)>0 OR instr(c.title,?)>0)'
        params.push(term, term)
      }
      if (module) {
        where += children ? ' AND (c.module=? OR instr(c.module,?)=1)' : ' AND c.module=?'
        params.push(module)
        if (children) params.push(module + '/')
      }
    }
    const total = Number(db.prepare(`SELECT count(*) AS n ${from} ${where}`).get(...params)?.n)
    page = Math.min(page, Math.max(1, Math.ceil(total / size)))
    const rows = db.prepare(`SELECT v.data ${id === undefined ? current : from}
      ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size)
    return {
      items: rows.map((row) => JSON.parse(String(row.data))),
      total, page, modules: modules.all(project).map((row) => String(row.module)),
    }
  }

  /** @param {number[]} projects @param {LibrarySearch} query */
  function search(projects, query) {
    const { term, words, current, limit, offset } = searchTerms(query)
    const match = words.map(() => '(instr(code,?)>0 OR instr(title,?)>0)').join(' AND ')
    const rows = db.prepare(`WITH hits AS (
      SELECT project,id,version, CASE WHEN code=? THEN 0 WHEN title=? THEN 1 ELSE 2 END AS rank,
        (project=?) AS preferred FROM library_cases
      WHERE project IN (SELECT value FROM json_each(?)) AND ${match}
      ORDER BY rank,preferred DESC,id DESC,project LIMIT ? OFFSET ?
    ) SELECT hits.project,v.data FROM hits JOIN library_versions v USING(project,id,version)
      ORDER BY hits.rank,hits.preferred DESC,hits.id DESC,hits.project`)
      .all(term, term, current, JSON.stringify(projects), ...words.flatMap((word) => [word, word]), limit, offset)
    return libraryResults(rows.map(({ project, data }) => ({ project, data })))
  }

  return { writer, page, search }
}
