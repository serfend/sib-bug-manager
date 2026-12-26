import { randomUUID } from 'node:crypto'
import { attachmentFiles, verifyBytes } from '../attachments/attachment-files.mjs'

export function openAttachmentStorage(db, { initialize = true } = {}) {
  const filename = db.prepare("SELECT file FROM pragma_database_list WHERE name='main'").get().file
  const root = filename && process.env.SIB_ATTACHMENT_ROOT

  // Keep the legacy NOT NULL BLOB column intact. An empty BLOB is only valid with a file reference.
  if (initialize) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS attachment_storage (
        id INTEGER PRIMARY KEY CHECK(id=1), namespace TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS attachment_files (
        attachment INTEGER PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
        key TEXT UNIQUE NOT NULL, sha256 TEXT NOT NULL
      );
    `)
    if (root) db.prepare('INSERT OR IGNORE INTO attachment_storage VALUES (1,?)').run(randomUUID())
  }

  const namespace = db.prepare('SELECT namespace FROM attachment_storage WHERE id=1').get()?.namespace
  const files = root
    ? attachmentFiles(root, namespace, {
        create: initialize && !db.prepare('SELECT 1 FROM attachment_files LIMIT 1').get(),
      })
    : null
  const reference = db.prepare('SELECT key, sha256 FROM attachment_files WHERE attachment=?')
  const blob = db.prepare('SELECT data FROM attachments WHERE id=?')
  const link = db.prepare('INSERT INTO attachment_files (attachment,key,sha256) VALUES (?,?,?)')
  const unlink = db.prepare('DELETE FROM attachment_files WHERE attachment=?')

  function read({ id, size }) {
    const ref = reference.get(id)
    if (ref && files) return files.read({ ...ref, size })
    return verifyBytes(blob.get(id)?.data, size, ref?.sha256)
  }

  // File creation precedes publication; removal follows commit. Never unlink a live reference on rollback.
  function change(transaction, fn) {
    const created = []
    const removed = []
    function attach(id, data) {
      if (!files) return
      const file = files.write(data)
      created.push(file.key)
      link.run(id, file.key, file.sha256)
    }
    function detach(id) {
      const ref = reference.get(id)
      if (!ref) return
      if (!files) throw Object.assign(new Error('请先恢复附件存储配置'), { status: 503 })
      unlink.run(id)
      removed.push(ref.key)
    }
    let result
    try {
      result = transaction(() => fn({ attach, detach }))
    } catch (error) {
      for (const key of created) files.discard(key)
      throw error
    }
    for (const key of removed) files.discard(key)
    return result
  }

  return { files, read, change }
}
