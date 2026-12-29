import { requireSession, teamWriter } from './team.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import {
  evidenceColumns, evidenceInsert, evidenceScope, evidenceValues, verifyEvidenceTarget, verifyRemoval, verifyUpload,
} from '../workspace/step-evidence.mjs'

export const stepEvidenceSchema = `
  CREATE TABLE step_evidence (
    id text PRIMARY KEY, project integer NOT NULL REFERENCES projects ON DELETE CASCADE,
    plan integer NOT NULL, case_id integer NOT NULL, run integer NOT NULL, step integer NOT NULL,
    "user" integer NOT NULL REFERENCES members, type text NOT NULL, size integer NOT NULL,
    created bigint NOT NULL, sha256 text NOT NULL, data bytea NOT NULL,
    CHECK (size > 0 AND octet_length(data) = size)
  );
  CREATE INDEX step_evidence_run ON step_evidence(project, plan, case_id, run, created);
`

const scope = 'project=$1 AND plan=$2 AND case_id=$3 AND run=$4'

export function postgresStepEvidence(db) {
  const write = teamWriter(db)
  return (ctx, action, upload) => {
    const writing = action === 'upload' || action === 'remove'
    async function perform(tx) {
      const actor = await requireSession(tx, ctx.session)
      // Serialize quotas for the project. Membership and plan mutations take the directory lock.
      const project = await tx.one('SELECT "testPlans" FROM projects WHERE id=$1' +
        (writing ? ' FOR UPDATE' : ''), [ctx.project])
      verifyEvidenceTarget(ctx, actor, project && JSON.parse(project.testPlans), writing || action === 'prepare')
      if (action === 'prepare') return
      const args = evidenceScope(ctx)
      if (action === 'list') {
        const files = await tx.all(`SELECT ${evidenceColumns} FROM step_evidence
          WHERE ${scope} ORDER BY created,id`, args)
        return { actor, files }
      }
      const file = await tx.one(`SELECT ${evidenceColumns}${action === 'download' ? ',data' : ''}
        FROM step_evidence WHERE ${scope} AND step=$5 AND id=$6`, [...args, ctx.step, ctx.id])
      if (action === 'upload') {
        const usage = await tx.one(`SELECT count(*) AS count, coalesce(sum(size),0) AS bytes,
          (SELECT coalesce(sum(size),0) FROM step_evidence WHERE project=$1) AS total
          FROM step_evidence WHERE ${scope}`, args)
        verifyUpload(file, upload, usage)
        if (!file) {
          const inserted = await tx.one(`${evidenceInsert} VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
            ON CONFLICT DO NOTHING RETURNING id`, evidenceValues(ctx, upload))
          check(inserted, '附件编号冲突，请重新选择文件', 409)
        }
        return file ?? upload
      }
      check(file, '执行附件不存在或已删除', 404)
      if (action === 'download') return file
      verifyRemoval(actor, file)
      await tx.query('DELETE FROM step_evidence WHERE id=$1', [file.id])
    }
    return writing ? write(perform, { changed: false }) : db.read(perform)
  }
}
