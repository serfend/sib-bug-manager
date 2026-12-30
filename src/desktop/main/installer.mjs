import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, readdirSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { receiveInstaller } from '../../api/install-package.mjs'
import { check } from '../../api/workspace/workspace-rules.mjs'

export function canInstall(executable, paths) {
  const root = dirname(executable)
  return existsSync(join(root, 'Uninstall SibTrack.exe')) && paths.every(path => {
    const fromApp = relative(root, path)
    return isAbsolute(path) && (isAbsolute(fromApp) || fromApp.startsWith('..' + sep))
  })
}

export function desktopInstaller(localDir, filename, quit) {
  const dir = join(localDir, 'full-updates')
  // A prior run may have exited before installation. Never execute leftovers.
  const discard = path => rm(path, { force: true }).catch(() => {})
  try {
    if (existsSync(dir)) {
      if (!lstatSync(dir).isDirectory()) return
      for (const name of readdirSync(dir)) {
        if (/^[a-f0-9-]{36}\.(part|exe)$/.test(name)) void discard(join(dir, name))
      }
    }
  } catch {
    return // An inaccessible cache must not prevent a normal desktop launch.
  }
  return {
    async stage(stream, { target, archive }, recheck, unlock) {
      const id = randomUUID()
      const part = join(dir, id + '.part')
      const execPath = join(dir, id + '.exe')
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        check(lstatSync(dir).isDirectory(), '安装缓存目录不可用。', 503)
        await receiveInstaller(stream, part, archive)
        await recheck()
      } catch (error) {
        await discard(part)
        if (error.status) throw error
        check(false, '无法保存安装程序，请检查磁盘空间和用户目录写入权限。', 503)
      }
      const job = { id, target }
      return { ...job, start: () => quit({
        cancel: () => {
          this.result = { ...job, state: 'cancelled' }
          void discard(part)
          unlock()
        },
        async prepare() {
          // All windows have agreed to quit and the embedded service has drained.
          const { snapshot } = await import('../../deploy/server/snapshot.mjs')
          await snapshot(filename + '.team', process.env.SIB_ATTACHMENT_ROOT, id)
          const hash = createHash('sha256')
          for await (const chunk of createReadStream(part)) hash.update(chunk)
          if (hash.digest('hex') !== archive.sha256) throw Error('安装程序已变化。')
          await rename(part, execPath)
          return { execPath, args: ['/S', '--updated', '--force-run'] }
        },
      }) }
    },
  }
}
