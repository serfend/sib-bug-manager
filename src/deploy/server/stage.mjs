import { randomUUID } from 'node:crypto'
import { createWriteStream, readFileSync, statSync } from 'node:fs'
import { copyFile, lstat, mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { openPromise } from 'yauzl'
import { webFile } from '../../api/hot-package.mjs'
import { receiveInstaller } from '../../api/install-package.mjs'
import { check } from '../../api/workspace/workspace-rules.mjs'

export function checkWeb(dist) {
  try {
    const { version } = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
    const html = readFileSync(join(dist, 'index.html'), 'utf8')
    const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((match) => match[1])
    if (!version || !assets.some((name) => name.endsWith('.js'))) throw Error()
    for (const name of ['config.js', ...assets]) {
      const file = statSync(join(dist, name))
      if (!file.isFile() || !file.size) throw Error()
    }
    return version
  } catch {
    throw Error('dist 网页文件缺失或损坏，请重新完整解压服务端 ZIP。')
  }
}

const required = new Set(['start.bat', 'server.env.example', 'server.cjs', 'postgres.cjs',
  'runtime/node.exe', 'runtime/LICENSE', 'dist/version.json', 'dist/config.js'])

async function unpack(path, dir, expected) {
  const zip = await openPromise(path, { strictFileNames: true })
  const missing = new Set(required)
  let size = 0
  try {
    if (zip.entryCount > 1100) throw Error()
    for (const folder of ['dist', 'dist/assets', 'runtime']) await mkdir(join(dir, folder))
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName
      if (['dist/', 'dist/assets/', 'runtime/'].includes(name)) continue
      if (!required.has(name) && !(name.startsWith('dist/') && webFile(name.slice(5)))) throw Error()
      size += entry.uncompressedSize
      if (size > 1024 ** 3 || entry.isEncrypted() || !entry.uncompressedSize && name !== 'dist/config.js') throw Error()
      await pipeline(await zip.openReadStreamPromise(entry),
        createWriteStream(join(dir, name), { flags: 'wx', mode: 0o600 }))
      missing.delete(name)
    }
  } finally {
    zip.close()
  }
  const dist = join(dir, 'dist')
  const meta = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
  if (missing.size || checkWeb(dist) !== expected.target || meta.format !== 1 ||
      ['server', 'desktop', 'api', 'publicKey'].some(key => meta[key] !== expected[key])) throw Error()
}

// Never extract, let alone execute, bytes before checking the signed release digest.
export async function stageUpdate(root, stream, expected, recheck) {
  const { archive, target } = expected
  const id = randomUUID()
  const dir = join(root, id)
  const path = join(dir, 'release.zip')
  const database = resolve((process.env.SIB_DB || '.data/sib.sqlite') + '.team')
  const backups = database + '.backups'
  const probe = join(backups, id + '.probe')
  try {
    const stat = await lstat(database)
    if (!stat.isFile() || stat.nlink !== 1) throw Error()
    await mkdir(backups, { recursive: true, mode: 0o700 })
    if (!(await lstat(backups)).isDirectory()) throw Error()
    await writeFile(probe, '', { flag: 'wx', mode: 0o600 })
    await rm(probe)
  } catch {
    check(false, '无法准备备份，服务仍在运行。请检查团队数据库是否为普通文件，以及数据库旁的备份目录是否可写。', 422)
  }
  try {
    await mkdir(root, { recursive: true, mode: 0o700 })
    await mkdir(dir, { mode: 0o700 })
    await receiveInstaller(stream, path, archive)
    await unpack(path, dir, expected)
    // The original launcher directory owns deployment settings across upgrades.
    await copyFile(resolve('dist/config.js'), join(dir, 'dist/config.js'))
    await rm(path)
    await recheck()
    return { id, target }
  } catch (error) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    if (error.status) throw error
    check(false, '未能准备新版，服务仍在运行。请检查完整包、磁盘空间和目录写入权限。', 422)
  }
}
