import { lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const retention = 7 * 24 * 60 * 60 * 1000
const batch = /^v(\d+\.\d+\.\d+)_(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z)$/
const stamp = time => new Date(time).toISOString().replaceAll(':', '-')

function artifactVersion(entry, target = 'all') {
  const { name } = entry
  if (entry.isDirectory() && target !== 'desktop') return /^SibTrack-Server-(\d+\.\d+\.\d+)$/.exec(name)?.[1]
  if (!entry.isFile()) return
  const hot = /^SibTrack-HotUpdate-(\d+\.\d+\.\d+)\.sibhot$/.exec(name)
  if (hot) return hot[1]
  if (target !== 'desktop') {
    const server = /^SibTrack-Server-(\d+\.\d+\.\d+)\.zip$/.exec(name)
    if (server) return server[1]
  }
  if (target !== 'backend') return /^SibTrack-Setup-(\d+\.\d+\.\d+)-x64\.exe(?:\.blockmap)?$/.exec(name)?.[1]
}

function prune(archive, cutoff) {
  for (const entry of readdirSync(archive, { withFileTypes: true })) {
    const match = batch.exec(entry.name)
    if (!entry.isDirectory() || !match || match[2] >= cutoff) continue
    const dir = join(archive, entry.name)
    try {
      // Launch directories can contain server.env and live data. Only expire package files.
      for (const file of readdirSync(dir, { withFileTypes: true })) {
        if (file.isFile() && artifactVersion(file) === match[1]) unlinkSync(join(dir, file.name))
      }
      if (!readdirSync(dir).length) rmdirSync(dir)
    } catch (error) {
      console.warn('清理过期归档失败：' + error.message)
    }
  }
}

export function archiveReleases(output, target, version, now = Date.now()) {
  const archive = join(output, 'archive')
  const existing = lstatSync(archive, { throwIfNoEntry: false })
  if (existing && !existing.isDirectory()) throw Error('归档路径不是普通目录：' + archive)
  // Renaming keeps the build mtime. Use the batch timestamp for the full seven days.
  if (existing) prune(archive, stamp(now - retention))
  const created = new Set()
  for (const entry of readdirSync(output, { withFileTypes: true })) {
    const old = artifactVersion(entry, target)
    if (!old || old.localeCompare(version, 'en', { numeric: true }) >= 0) continue
    const dir = join(archive, `v${old}_${stamp(now)}`)
    if (!existing && !created.size) mkdirSync(archive)
    if (!created.has(dir)) {
      mkdirSync(dir)
      created.add(dir)
    }
    try {
      renameSync(join(output, entry.name), join(dir, entry.name))
    } catch (error) {
      console.warn('归档旧发布产物失败：' + error.message)
    }
  }
}
