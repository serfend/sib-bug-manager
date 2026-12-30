import { linkSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

// Version the copies first. A client batch can include its build counter in the same commit.
export function stageVersion(stage, npm, increment, extra = []) {
  const files = [...extra, 'package-lock.json', 'package.json']
  const originals = files.map(file => readFileSync(file))
  const previous = JSON.parse(originals[files.indexOf('package.json')]).version
  const staged = files.map(file => join(stage, basename(file)))
  staged.forEach((file, i) => writeFileSync(file, originals[i]))
  npm(['--prefix', stage, 'version', increment, '--no-git-tag-version', '--ignore-scripts'])
  const { version } = JSON.parse(readFileSync(join(stage, 'package.json'), 'utf8'))
  const lock = JSON.parse(readFileSync(join(stage, 'package-lock.json'), 'utf8'))
  if (!/^\d+\.\d+\.\d+$/.test(version) || lock.version !== version || lock.packages[''].version !== version)
    throw Error('无法同步发布版本号。')

  function commit(output, artifacts, directory) {
    const published = []
    let replaced = 0
    // Serialize the short compare-and-publish step across both release entry points.
    const lockDir = 'release/.version-lock'
    mkdirSync(lockDir)
    try {
      if (files.some((file, i) => !readFileSync(file).equals(originals[i])))
        throw Error('打包期间项目版本文件发生变化，请核对后重新发布。')
      for (const artifact of artifacts) {
        const destination = join(output, artifact)
        linkSync(join(stage, artifact), destination)
        published.push(destination)
      }
      for (const [i, file] of files.entries()) {
        renameSync(staged[i], file)
        replaced++
      }
      // Publish the runnable tree last so rollback never has to delete a live installation.
      if (directory) {
        const destination = join(output, directory)
        if (lstatSync(destination, { throwIfNoEntry: false }))
          throw Error('发布目录已存在，不会覆盖：' + destination)
        renameSync(join(stage, directory), destination)
      }
    } catch (error) {
      for (let i = 0; i < replaced; i++) writeFileSync(files[i], originals[i])
      for (const file of published) rmSync(file)
      throw error
    } finally {
      rmSync(lockDir, { recursive: true })
    }
  }
  return { version, previous, commit }
}
