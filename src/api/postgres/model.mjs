import { checkModelAccess, checkModelWrite, modelCandidates } from '../workspace/model.mjs'
import { founder, requireSession, teamWriter } from './team.mjs'
import { documentWrites, planDocuments } from '../workspace/knowledge-index.mjs'
import { loadIssues } from './issues.mjs'

export function postgresModel(db) {
  const write = teamWriter(db)
  return {
    config: () => db.read(async tx => (await tx.one('SELECT model FROM settings')).model),
    ...documentWrites((sql, params) => db.write(tx => tx.one(sql, params))),
    documents(project, withContent = false, codes) {
      return db.read(async tx => {
        const params = project ? [project] : []
        const scope = project ? ' AND project=$1' : ''
        const items = await tx.all('SELECT id,"defectSources" FROM projects' + (project ? ' WHERE id=$1' : ''), params)
        const issues = await tx.all(`SELECT id,project,updated,rev,extra::json->>'sourceIds' AS sources,
          (SELECT coalesce(max(position),-1)+1 FROM issue_history WHERE issue_id=issues.id) AS events
          FROM issues WHERE extra::json->>'duplicateOf' IS NULL` + scope + ' ORDER BY updated DESC,id DESC', params)
        const docs = await tx.all('SELECT project,code,version,token,attempt,failures,retry' +
          (withContent ? ',article' : '') + ' FROM knowledge_documents WHERE 1=1' + scope +
          (codes ? ' AND code=ANY($2::text[])' : ''), codes ? [...params, codes] : params)
        return planDocuments(items.map(row => ({ id: row.id, defectSources: JSON.parse(row.defectSources) })), issues, docs)
      })
    },
    readIssues(project, ids) {
      return db.read(tx => loadIssues(tx, { projects: [project] }, { ids }))
    },
    save(session, revision, next) {
      return write(async tx => {
        const actor = await requireSession(tx, session)
        const { model } = await tx.one('SELECT model FROM settings FOR UPDATE')
        checkModelWrite(actor, await founder(tx), model, revision)
        await tx.query('UPDATE settings SET model=$1', [next])
      }, { changed: false })
    },
    candidates(session, input, detailed) {
      return db.read(async tx => {
        const ids = checkModelAccess(await requireSession(tx, session), input)
        const row = await tx.one('SELECT "defectSources",knowledge FROM projects WHERE id=$1', [input.project])
        const project = row && { defectSources: JSON.parse(row.defectSources), knowledge: JSON.parse(row.knowledge) }
        const titles = await tx.all('SELECT id,title FROM issues WHERE project=$1 AND id=ANY($2::bigint[])', [input.project, ids])
        return modelCandidates(project, titles, input.codes, detailed)
      })
    },
  }
}
