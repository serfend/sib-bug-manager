import { generalAttachment } from '../../shared/attachments.mjs'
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
