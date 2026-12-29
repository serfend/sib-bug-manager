import { generalAttachment } from '../../shared/attachments.mjs'
import { evidenceLimits } from '../../shared/step-evidence.mjs'
import { openAttachmentStorage } from '../sqlite/attachment-storage.mjs'
import { verifyBytes } from '../attachments/attachment-files.mjs'
import { checksum } from './files.mjs'
import { table } from './transfer.mjs'

export function attachmentSource(sqlite) {
  const linked = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE name='attachment_files'").get()
    && sqlite.prepare('SELECT 1 FROM attachment_files LIMIT 1').get()
  if (linked && !process.env.SIB_ATTACHMENT_ROOT) {
    throw Error('PostgreSQL: 导入文件附件需要配置源库 SIB_ATTACHMENT_ROOT')
  }
  const storage = linked ? openAttachmentStorage(sqlite, { initialize: false }) : null
  const rows = sqlite.prepare('SELECT * FROM attachments ORDER BY id')
  const start = (sqlite.prepare("SELECT seq FROM sqlite_sequence WHERE name='attachments'").get()?.seq || 0) + 1

  // Never copy a live file reference across database namespaces.
  function* attachments() {
    for (const row of rows.iterate()) {
      const data = storage ? storage.read(row) : verifyBytes(row.data, row.size)
      if (row.data.length && !Buffer.from(row.data).equals(data)) {
        throw Error('PostgreSQL: SQLite 附件文件和原 BLOB 不一致')
      }
      // Read-only SQLite sources may predate the attachment kind column.
      yield { kind: generalAttachment, ...row, data, key: null, sha256: checksum(data) }
    }
  }
  return table('attachments', 'id issue user name type size width height created kind data key sha256',
    attachments, 'id', start)
}

export function stepEvidenceSource(sqlite) {
  const exists = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='step_evidence'").get()
  function* rows() {
    // Pre-evidence sources must still verify that the target table is empty.
    if (!exists) return
    const projects = JSON.parse(sqlite.prepare("SELECT data FROM workspace WHERE key='projects'").get().data)
    const cases = new Map()
    for (const project of projects) {
      for (const plan of project.testPlans ?? []) {
        for (const item of plan.cases) {
          if (item.history?.length) cases.set([project.id, plan.id, item.id].join(':'), item.history)
        }
      }
    }
    for (const row of sqlite.prepare('SELECT * FROM step_evidence ORDER BY id').iterate()) {
      const history = cases.get([row.project, row.plan, row.case_id].join(':'))
      const run = history?.[row.run - 1]
      if (!run?.result || run.legacy || !Number.isInteger(row.step) || row.step < 0 ||
          (row.step && !run.stepResults?.[row.step - 1]?.result)) {
        throw Error('PostgreSQL: 步骤附件与执行历史不一致')
      }
      const limit = row.type === 'image/png' ? evidenceLimits.file : row.type === 'text/plain' ? evidenceLimits.log : 0
      if (row.size > limit || !/^[0-9a-f]{32}$/.test(row.id)) throw Error('PostgreSQL: 步骤附件元数据无效')
      try {
        verifyBytes(row.data, row.size, row.sha256)
      } catch {
        throw Error('PostgreSQL: 步骤附件内容核对失败')
      }
      yield row
    }
  }
  return table('step_evidence', 'id project plan case_id run step user type size created sha256 data',
    rows, 'id COLLATE "C"')
}
