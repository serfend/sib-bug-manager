import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, parse } from 'node:path'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const digest = (data) => createHash('sha256').update(data).digest('hex')

export function verifyBytes(data, size, sha256) {
  if (
    !(data instanceof Uint8Array) ||
    !size ||
    data.length !== size ||
    (sha256 !== undefined && digest(data) !== sha256)
  )
    throw new Error('附件长度或 SHA-256 校验失败')
  return data
}

function syncDirectory(path) {
  // fsync of the file alone does not persist its directory entry on POSIX.
  if (process.platform === 'win32') return
  const fd = openSync(path, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

// Only the trusted root is configurable. Neither path component comes from a request.
export function attachmentDirectory(root, namespace, { create = false } = {}) {
  if (!isAbsolute(root) || (process.platform === 'win32' && parse(root).root.length < 2))
    throw new Error('SIB_ATTACHMENT_ROOT 必须是绝对路径')
  if (!uuid.test(namespace)) throw new Error('附件库标识无效')
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 })
  const directory = join(realpathSync(root), namespace)
  if (create && mkdirSync(directory, { recursive: true, mode: 0o700 })) syncDirectory(root)

  if (!lstatSync(directory).isDirectory()) throw new Error('附件库目录无效或为符号链接')
  return {
    directory,
    filename(key) {
      if (!uuid.test(key)) throw new Error('附件键无效')
      return join(directory, key + '.bin')
    },
  }
}

export function attachmentFiles(root, namespace, options) {
  const { directory, filename } = attachmentDirectory(root, namespace, options)

  function checkDirectory() {
    if (!lstatSync(directory).isDirectory()) throw new Error('附件库目录无效或为符号链接')
  }

  function pathFor(key) {
    checkDirectory()
    return filename(key)
  }

  function read({ key, size, sha256 }) {
    const path = pathFor(key)
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size !== size) throw new Error('附件文件类型或长度不符')
    return verifyBytes(readFileSync(path), size, sha256)
  }

  function remove(key) {
    const path = pathFor(key)
    try {
      if (!lstatSync(path).isFile()) throw new Error('拒绝删除非普通附件文件')
      unlinkSync(path)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }

  function discard(key) {
    try {
      remove(key)
    } catch (error) {
      // A committed deletion must not look like a failed transaction to the client.
      console.warn('附件文件清理失败，请执行孤立文件检查', key, error.code || error.message)
    }
  }

  function write(data) {
    const file = { key: randomUUID(), size: data.length, sha256: digest(data) }
    // The SQLite commit publishes the key. Never overwrite even on a key collision.
    const fd = openSync(pathFor(file.key), 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, data)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      syncDirectory(directory)
      read(file)
      return file
    } catch (error) {
      discard(file.key)
      throw error
    }
  }

  function keys() {
    checkDirectory()
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.bin'))
      .map((entry) => entry.name.slice(0, -4))
      .filter((key) => uuid.test(key))
  }

  return { read, write, remove, discard, keys }
}
