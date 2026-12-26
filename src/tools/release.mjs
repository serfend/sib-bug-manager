import { execFileSync } from 'node:child_process'
import {
  chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { path7za } from '7zip-bin'
import { buildSync } from 'esbuild'

function packageServer(stage, archive, npm) {
  const server = join(stage, 'server')
  const launcher = join(import.meta.dirname, '../deploy/server')
  buildSync({
    entryPoints: [join(import.meta.dirname, '../web/packaged.mjs')],
    outfile: join(server, 'server.cjs'),
    platform: 'node', target: 'node22', format: 'cjs', bundle: true,
    define: { 'import.meta.dirname': '__dirname' },
  })
  copyFileSync('release/backend/postgres.cjs', join(server, 'postgres.cjs'))
  cpSync('dist', join(server, 'dist'), { recursive: true })
  const bat = readFileSync(join(launcher, 'start.bat'), 'utf8')
  writeFileSync(join(server, 'start.bat'), bat.replace(/\r?\n/g, '\r\n'))
  copyFileSync(join(launcher, 'server.env.example'), join(server, 'server.env.example'))
  // npm ships the Unix binary without its executable bit. Leave a system 7za untouched.
  if (process.platform !== 'win32' && isAbsolute(path7za)) {
    const { mode } = statSync(path7za)
    if (!(mode & 0o100)) chmodSync(path7za, mode | 0o100)
  }
  npm(['run', 'build:server-runtime', '--', join(server, 'runtime')])
  const files = ['start.bat', 'server.env.example', 'server.cjs', 'postgres.cjs', 'dist', 'runtime']
  execFileSync(path7za, ['a', '-tzip', resolve(stage, archive), ...files], {
    cwd: server, stdio: 'inherit',
  })
}

export function release(target, npm) {
  mkdirSync('release', { recursive: true })
  const stage = mkdtempSync(join('release', '.pending-'))
  let pendingWebVersion = false
  try {
    // Run npm's versioning on copies so a failed build never consumes a version.
    const files = ['package.json', 'package-lock.json']
    const originals = files.map((file) => readFileSync(file))
    files.forEach((file, i) => writeFileSync(join(stage, file), originals[i]))
    npm(['--prefix', stage, 'version', 'patch', '--no-git-tag-version', '--ignore-scripts'])
    const { version } = JSON.parse(readFileSync(join(stage, 'package.json'), 'utf8'))
    const lock = JSON.parse(readFileSync(join(stage, 'package-lock.json'), 'utf8'))
    if (!/^\d+\.\d+\.\d+$/.test(version) || lock.version !== version || lock.packages[''].version !== version)
      throw Error('无法同步发布版本号。')

    console.log('正在打包 SibTrack ' + version)
    npm('build:frontend', { VITE_API_HOST: '' })
    writeFileSync('dist/version.json', JSON.stringify({ version }) + '\n')
    pendingWebVersion = true
    const archive = `SibTrack-Server-${version}.zip`
    const installer = `SibTrack-Setup-${version}-x64.exe`
    const artifacts = []
    if (target !== 'desktop') {
      npm('build:backend')
      packageServer(stage, archive, npm)
      artifacts.push(archive)
    }
    if (target !== 'backend') {
      npm(['run', 'desktop:installer', '--', '--config.extraMetadata.version=' + version])
      if (!statSync(join('release', installer)).size) throw Error('Windows 安装包为空。')
      artifacts.push(installer)
    }

    if (files.some((file, i) => !readFileSync(file).equals(originals[i])))
      throw Error('打包期间项目版本文件发生变化，请核对后重新发布。')
    if (target !== 'desktop') renameSync(join(stage, archive), join('release', archive))
    renameSync(join(stage, 'package-lock.json'), 'package-lock.json')
    try {
      renameSync(join(stage, 'package.json'), 'package.json')
    } catch (error) {
      writeFileSync('package-lock.json', originals[1])
      throw error
    }
    pendingWebVersion = false
    console.log(`SibTrack ${version} 发布完成：`)
    for (const name of artifacts) console.log(resolve('release', name))
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 })
    if (pendingWebVersion) rmSync('dist/version.json', { force: true })
  }
}
