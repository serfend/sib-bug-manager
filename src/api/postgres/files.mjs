import { createHash, randomUUID } from 'node:crypto'
import { open, readFile, lstat, unlink } from 'node:fs/promises'
import { attachmentDirectory, verifyBytes } from '../attachments/attachment-files.mjs'

export const checksum = (data) => createHash('sha256').update(data).digest('hex')

export function postgresFiles(root, namespace, create) {
  const { directory, filename } = attachmentDirectory(root, namespace, { create })

  async function pathFor(key) {
    if (!(await lstat(directory)).isDirectory()) throw Error('附件目录不可用')
    return filename(key)
  }

  async function read({ key, size, sha256 }) {
    const path = await pathFor(key)
    const stat = await lstat(path)
    if (!stat.isFile() || stat.size !== size) throw Error('附件文件类型或长度不符')
    return verifyBytes(await readFile(path), size, sha256)
  }

  async function discard(key) {
    try {
      const path = await pathFor(key)
      if (!(await lstat(path)).isFile()) throw Error()
      await unlink(path)
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('PostgreSQL: 附件清理失败，请检查独立存储目录', key)
    }
  }

  async function write(tx, data, sha256) {
    const key = randomUUID()
    const fd = await open(await pathFor(key), 'wx', 0o600)
    tx.afterRollback(() => discard(key))
    try {
      await fd.writeFile(data)
      await fd.sync()
    } finally {
      await fd.close()
    }
    if (process.platform !== 'win32') {
      const dir = await open(directory, 'r')
      try { await dir.sync() } finally { await dir.close() }
    }
    await read({ key, size: data.length, sha256 })
    return key
  }

  return { write, read, discard }
}
