import { checkModelAccess, checkModelWrite, modelCandidates } from '../workspace/model.mjs'
import { documentWrites, knowledgeSchema, planDocuments } from '../workspace/knowledge-index.mjs'

export function sqliteModel(store, accounts) {
  store.db.exec(knowledgeSchema)
  const row = store.db.prepare("SELECT data FROM workspace WHERE key='model'")
  const config = () => {
    const value = row.get()
    if (value) return JSON.parse(value.data)
  }
  const titles = store.db.prepare('SELECT id,title FROM issues WHERE project=? AND id IN (SELECT value FROM json_each(?))')
  return {
    config,
    ...documentWrites((sql, params) => store.db.prepare(sql).get(Object.fromEntries(params.map((v, i) => [i + 1, v])))),
    documents(project, withContent = false, codes) {
      return store.transaction(() => {
        const params = project ? [project] : []
        const scope = project ? ' AND project=?' : ''
        const items = store.getProjects().filter(p => !project || p.id === project)
        const issues = store.db.prepare(`SELECT id,project,updated,rev,json_extract(extra,'$.sourceIds') AS sources,
          (SELECT coalesce(max(position),-1)+1 FROM issue_history WHERE issue_id=issues.id) AS events
          FROM issues WHERE json_extract(extra,'$.duplicateOf') IS NULL` + scope + ' ORDER BY updated DESC,id DESC').all(...params)
        const docs = store.db.prepare('SELECT project,code,version,token,attempt,failures,retry' +
          (withContent ? ',article' : '') + ' FROM knowledge_documents WHERE 1=1' + scope +
          (codes ? ' AND code IN (SELECT value FROM json_each(?))' : '')).all(...params, ...(codes ? [JSON.stringify(codes)] : []))
        return planDocuments(items, issues, docs)
      })
    },
    readIssues(project, ids) {
      return store.transaction(() => ids.map(id => store.getIssue(id)).filter(row => row?.project === project))
    },
    save(session, revision, next) {
      store.transaction(() => {
        checkModelWrite(accounts.current(session), accounts.founder(), config(), revision)
        store.set('model', next)
      })
    },
    candidates(session, input, detailed) {
      return store.transaction(() => {
        const ids = checkModelAccess(accounts.current(session), input)
        const project = store.getProjects().find(p => p.id === input.project)
        return modelCandidates(project, titles.all(input.project, JSON.stringify(ids)), input.codes, detailed)
      })
    },
  }
}
