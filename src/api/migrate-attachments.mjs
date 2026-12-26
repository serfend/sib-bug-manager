import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { verifyBytes } from './attachments/attachment-files.mjs'
import { openAttachmentStorage } from './sqlite/attachment-storage.mjs'

function migrate(db, mode) {
  const copy = mode === 'copy'
  const verify = mode === 'verify'
  const ids = db.prepare('SELECT id FROM attachments ORDER BY id')
  const blob = db.prepare('SELECT data FROM attachments WHERE id=?')
  const storage = openAttachmentStorage(db, { initialize: copy })
  const { files } = storage
  if (!files) throw new Error('必须指定 SIB_ATTACHMENT_ROOT 和持久化数据库')
  const row = db.prepare(`
    SELECT a.size, length(a.data) AS bytes, f.key, f.sha256
    FROM attachments a LEFT JOIN attachment_files f ON f.attachment=a.id WHERE a.id=?
  `)
  const stats = { copied: 0, repaired: 0, verified: 0, legacy: 0, retained: 0, pruned: 0, orphans: [], cleaned: 0 }

  function transaction(fn) {
    db.exec(verify ? 'BEGIN' : 'BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function check(id, attach) {
    try {
      const file = row.get(id)
      const source = file.bytes
        ? verifyBytes(blob.get(id).data, file.size, file.key === null ? undefined : file.sha256)
        : null
      if (source) stats.retained++
      if (file.key === null) {
        if (!source) throw new Error('没有可用的 BLOB 或文件引用')
        if (!attach) {
          stats.legacy++
          return
        }
        attach(id, source)
        stats.copied++
      } else {
        try {
          files.read(file)
        } catch (error) {
          // Repair only a missing file, never overwrite a different copy.
          if (!attach || !source || error.code !== 'ENOENT') throw error
          db.prepare('DELETE FROM attachment_files WHERE attachment=?').run(id)
          attach(id, source)
          stats.repaired++
        }
      }
      stats.verified++
    } catch (error) {
      throw new Error(`附件 #${id}: ${error.message}`)
    }
  }

  if (copy) {
    // Commit one verified file at a time; a rerun checks rather than duplicates completed rows.
    for (const { id } of ids.all()) storage.change(transaction, ({ attach }) => check(id, attach))
  }
  return transaction(() => {
    if (!copy) for (const { id } of ids.iterate()) check(id)
    const dangling = db.prepare(
      'SELECT 1 FROM attachment_files WHERE attachment NOT IN (SELECT id FROM attachments) LIMIT 1',
    )
    if (dangling.get()) throw new Error('存在无附件记录的文件引用，请检查数据库')
    const referenced = db.prepare('SELECT 1 FROM attachment_files WHERE key=?')
    stats.orphans = files.keys().filter((key) => !referenced.get(key))
    if (mode === 'prune-blobs') {
      if (stats.legacy) throw new Error('仍有未迁移的 BLOB，请先执行 copy')
      stats.pruned = db.prepare("UPDATE attachments SET data=x'' WHERE length(data)>0").run().changes
      stats.retained -= stats.pruned
    }
    if (mode === 'clean-orphans') {
      for (const key of stats.orphans) files.remove(key)
      stats.cleaned = stats.orphans.length
    }
    return stats
  })
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { confirm: { type: 'boolean' } },
  })
  const [mode, filename] = positionals
  if (positionals.length !== 2 || !['copy', 'verify', 'prune-blobs', 'clean-orphans'].includes(mode))
    throw new Error('用法: node src/api/migrate-attachments.mjs copy|verify|prune-blobs|clean-orphans <数据库文件> [--confirm]')
  if (['prune-blobs', 'clean-orphans'].includes(mode) && !values.confirm)
    throw new Error('此操作会删除数据，请先停服、备份并核对 verify 结果，再指定 --confirm')
  if (!process.env.SIB_ATTACHMENT_ROOT || !statSync(filename).isFile())
    throw new Error('请设置 SIB_ATTACHMENT_ROOT 并指定已存在的 SQLite 数据库文件')
  const db = new DatabaseSync(filename, { readOnly: mode === 'verify' })
  try {
    const result = migrate(db, mode)
    console.log(JSON.stringify(result))
    if (mode === 'verify' && (result.legacy || result.orphans.length)) process.exitCode = 2
  } finally {
    db.close()
  }
}

try {
  main()
} catch (error) {
  console.error('附件迁移检查失败:', error.message)
  process.exitCode = 1
}
