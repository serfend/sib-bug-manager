import { constants, copyFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { attachmentDirectory, attachmentFiles } from '../../api/attachments/attachment-files.mjs'

// Called only after the service process has drained and exited. Keep secrets in
// their original locations; this snapshot contains the team DB and its own files.
export async function snapshot(filename, root, id) {
  const dir = filename + '.backups'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const folder = join(dir, id)
  mkdirSync(folder, { mode: 0o700 })
  const destination = join(folder, 'team.sqlite')
  const db = new DatabaseSync(filename, { readOnly: true })
  let original, saved
  try {
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('数据库检查失败')
    await backup(db, destination)
    const refs = db.prepare('SELECT key, sha256, size FROM attachment_files JOIN attachments ON attachment=attachments.id')
    if (refs.get()) {
      const namespace = db.prepare('SELECT namespace FROM attachment_storage WHERE id=1').get().namespace
      original = attachmentDirectory(root, namespace)
      saved = attachmentDirectory(folder, namespace, { create: true })
      const files = attachmentFiles(root, namespace)
      for (const ref of refs.iterate()) {
        writeFileSync(saved.filename(ref.key), files.read(ref), { flag: 'wx', mode: 0o600, flush: true })
      }
    }
  } finally {
    db.close()
  }
  console.log('升级备份：' + folder)
  return function restore() {
    // No service has been admitted to this database since the snapshot.
    if (saved) {
      const source = new DatabaseSync(destination, { readOnly: true })
      try {
        mkdirSync(original.directory, { recursive: true, mode: 0o700 })
        for (const { key } of source.prepare('SELECT key FROM attachment_files').iterate()) {
          const path = original.filename(key)
          copyFileSync(saved.filename(key), path + '.' + id, constants.COPYFILE_EXCL)
          renameSync(path + '.' + id, path)
        }
      } finally {
        source.close()
      }
    }
    const temp = filename + '.' + id
    copyFileSync(destination, temp, constants.COPYFILE_EXCL)
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (existsSync(filename + suffix)) renameSync(filename + suffix, join(folder, 'failed' + suffix))
    }
    renameSync(temp, filename)
  }
}
