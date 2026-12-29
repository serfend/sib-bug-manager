import { check } from '../workspace/workspace-rules.mjs'
import {
  evidenceColumns, evidenceInsert, evidenceScope, evidenceValues, verifyEvidenceTarget, verifyRemoval, verifyUpload,
} from '../workspace/step-evidence.mjs'

export function sqliteStepEvidence({ db, getProjects, transaction }) {
  transaction(() => db.exec(`
    CREATE TABLE IF NOT EXISTS step_evidence (
      id TEXT NOT NULL PRIMARY KEY, project INTEGER NOT NULL, plan INTEGER NOT NULL,
      case_id INTEGER NOT NULL, run INTEGER NOT NULL, step INTEGER NOT NULL,
      "user" INTEGER NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
      created INTEGER NOT NULL, sha256 TEXT NOT NULL, data BLOB NOT NULL,
      CHECK (size > 0 AND length(data) = size)
    );
    CREATE INDEX IF NOT EXISTS step_evidence_run ON step_evidence(project,plan,case_id,run,created);
  `))
  const scope = 'project=? AND plan=? AND case_id=? AND run=?'
  const list = db.prepare(`SELECT ${evidenceColumns} FROM step_evidence WHERE ${scope} ORDER BY created,id`)
  const find = (bytes) => db.prepare(`SELECT ${evidenceColumns}${bytes ? ',data' : ''}
    FROM step_evidence WHERE ${scope} AND step=? AND id=?`)
  const get = find(false)
  const download = find(true)
  const usage = db.prepare(`SELECT count(*) AS count, coalesce(sum(size),0) AS bytes,
    (SELECT coalesce(sum(size),0) FROM step_evidence WHERE project=?) AS total FROM step_evidence WHERE ${scope}`)
  const insert = db.prepare(`${evidenceInsert} VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
  const remove = db.prepare('DELETE FROM step_evidence WHERE id=?')

  return (ctx, action, upload) => transaction(() => {
    const actor = ctx.current()
    const project = getProjects().find((p) => p.id === ctx.project)
    verifyEvidenceTarget(ctx, actor, project?.testPlans, ['prepare', 'upload', 'remove'].includes(action))
    if (action === 'prepare') return
    const args = evidenceScope(ctx)
    if (action === 'list') return { actor, files: list.all(...args) }
    const file = (action === 'download' ? download : get).get(...args, ctx.step, ctx.id)
    if (action === 'upload') {
      verifyUpload(file, upload, usage.get(ctx.project, ...args))
      if (!file) check(insert.run(...evidenceValues(ctx, upload)).changes, '附件编号冲突，请重新选择文件', 409)
      return file ?? upload
    }
    check(file, '执行附件不存在或已删除', 404)
    if (action === 'download') return file
    verifyRemoval(actor, file)
    remove.run(file.id)
  })
}
