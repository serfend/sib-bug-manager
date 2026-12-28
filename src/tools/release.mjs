import { execFileSync } from 'node:child_process'
import {
  chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { path7za } from '7zip-bin'
import { buildSync } from 'esbuild'
import { stageVersion } from './version.mjs'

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
    const { version, commit } = stageVersion(stage, npm, 'patch')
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

    commit('release', target === 'desktop' ? [] : [archive])
    pendingWebVersion = false
    console.log(`SibTrack ${version} 发布完成：`)
    for (const name of artifacts) console.log(resolve('release', name))
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 })
    if (pendingWebVersion) rmSync('dist/version.json', { force: true })
  }
}
