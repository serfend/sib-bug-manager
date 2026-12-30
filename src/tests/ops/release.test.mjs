import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import test from 'node:test'
import { path7za } from '7zip-bin'
import { localOrigin, runningVersion } from '../../deploy/server/running.mjs'
import { archiveReleases } from '../../tools/release-archive.mjs'

const shortcuts = join(import.meta.dirname, '../../tools/shortcuts.mjs')

test('the local release check reports the installed server, not a newer web update', async t => {
  const origin = localOrigin('0.0.0.0', 18423)
  assert.equal(origin, 'http://127.0.0.1:18423')
  assert.equal(localOrigin('remote.example', 18423), undefined)
  const health = { service: 'SibTrack', protocol: 1, teamOnly: true, frontend: true }
  const info = { version: '1.2.3' }
  t.mock.method(globalThis, 'fetch', async url => Response.json(url === origin + '/api/health' ? health : info))
  assert.equal(await runningVersion(origin), '1.2.3')
  info.baseVersion = '1.2.2'
  assert.equal(await runningVersion(origin), '1.2.2')
  health.frontend = false
  assert.equal(await runningVersion(origin), undefined)
})

test('releases archive only replaced artifacts and expire them strictly after seven days in the archive', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sib archive '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const now = Date.parse('2026-01-01T10:00:00Z')
  const week = 7 * 24 * 60 * 60 * 1000
  const archive = join(dir, 'archive')
  const server = 'SibTrack-Server-1.2.9.zip'
  const setup = 'SibTrack-Setup-1.2.9-x64.exe'
  const old = [server, setup, setup + '.blockmap', 'SibTrack-HotUpdate-1.2.9.sibhot']
  const keep = ['SibTrack-Server-1.2.10.zip', 'SibTrack-Setup-1.2.11-x64.exe', 'latest.yml', 'notes.zip']
  for (const name of [...old, ...keep]) writeFileSync(join(dir, name), name)
  utimesSync(join(dir, server), 1, 1)
  const current = 'SibTrack-Server-1.2.10'
  mkdirSync(join(dir, current))
  archiveReleases(dir, 'all', '1.2.10', now)
  const first = join(archive, 'v1.2.9_2026-01-01T10-00-00.000Z')
  assert.deepEqual(readdirSync(first).sort(), old.slice().sort())
  for (const name of old) {
    assert.ok(!existsSync(join(dir, name)))
    assert.equal(readFileSync(join(first, name), 'utf8'), name)
  }
  for (const name of [...keep, current]) assert.ok(existsSync(join(dir, name)))

  archiveReleases(dir, 'desktop', '1.2.12', now + week)
  assert.deepEqual(readdirSync(first).sort(), old.slice().sort())
  assert.ok(existsSync(join(dir, 'SibTrack-Server-1.2.10.zip')))
  assert.ok(existsSync(join(dir, current)))
  const second = join(archive, 'v1.2.11_2026-01-08T10-00-00.000Z')
  assert.deepEqual(readdirSync(second), ['SibTrack-Setup-1.2.11-x64.exe'])
  archiveReleases(dir, 'desktop', '1.2.13', now + week + 1)
  assert.deepEqual(readdirSync(archive), ['v1.2.11_2026-01-08T10-00-00.000Z'])
  writeFileSync(join(second, 'notes.txt'), 'keep')
  writeFileSync(join(second, server), 'not part of this version')
  archiveReleases(dir, 'desktop', '1.2.14', now + 2 * week + 1)
  assert.deepEqual(readdirSync(second).sort(), [server, 'notes.txt'])
})

test('a server release archives leftover launch directories and never expires their local data', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sib archive server '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const old = 'SibTrack-Server-1.2.8'
  const keep = ['SibTrack-Server-1.2.11', old + '.bak', old + '.zip', 'runtime', 'backend']
  for (const name of keep) mkdirSync(join(dir, name))
  mkdirSync(join(dir, old, '.data'), { recursive: true })
  writeFileSync(join(dir, old, '.data/db.sqlite'), 'data')
  writeFileSync(join(dir, old, 'server.env'), 'config')
  const now = Date.parse('2026-01-01T10:00:00Z')
  archiveReleases(dir, 'backend', '1.2.10', now)
  const moved = join(dir, 'archive/v1.2.8_2026-01-01T10-00-00.000Z', old)
  assert.ok(!existsSync(join(dir, old)))
  assert.ok(existsSync(moved))
  for (const name of keep) assert.ok(existsSync(join(dir, name)))
  archiveReleases(dir, 'backend', '1.2.10', now + 8 * 86400000)
  assert.equal(readFileSync(join(moved, '.data/db.sqlite'), 'utf8'), 'data')
  assert.equal(readFileSync(join(moved, 'server.env'), 'utf8'), 'config')
})

test('archive cleanup does not follow linked directories', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sib archive links '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const target = join(dir, 'external')
  const archive = join(dir, 'archive')
  const file = join(target, 'SibTrack-Server-1.0.0.zip')
  mkdirSync(target)
  writeFileSync(file, 'keep')
  symlinkSync(target, archive, 'junction')
  assert.throws(() => archiveReleases(dir, 'all', '1.1.0'), /归档路径/)
  rmSync(archive)
  mkdirSync(archive)
  symlinkSync(target, join(archive, 'v1.0.0_2000-01-01T00-00-00.000Z'), 'junction')
  const linked = join(dir, 'SibTrack-Server-1.0.0')
  symlinkSync(target, linked, 'junction')
  archiveReleases(dir, 'all', '1.1.0')
  assert.ok(existsSync(linked))
  assert.ok(existsSync(file))
})

test('a failed desktop build does not consume a release; the server ZIP runs outside the project', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sib release '))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SIB_|NODE_PATH$|HOST$|PORT$)/i.test(name)))
  const manifest = { name: 'test-release', version: '1.2.9' }
  const lock = { ...manifest, lockfileVersion: 3, packages: { '': manifest } }
  // Supply small build outputs and fail at the last step, without invoking Electron or touching the real release.
  const scripts = {
    'build:frontend': 'node --version',
    'build:backend': 'node --version',
    'build:server-runtime': `node -e "require('fs').cpSync('runtime',process.argv[1],{recursive:true})" --`,
    'desktop:installer': 'node -e "process.exit(7)" --',
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ ...manifest, scripts }))
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify(lock))
  mkdirSync(join(root, 'runtime'))
  writeFileSync(join(root, 'runtime/LICENSE'), 'Offline fixture without a bundled executable')
  mkdirSync(join(root, 'dist/assets'), { recursive: true })
  const page = '<script src="/assets/test.js"></script>'
  writeFileSync(join(root, 'dist/index.html'), page)
  writeFileSync(join(root, 'dist/config.js'), '/* config */')
  writeFileSync(join(root, 'dist/assets/test.js'), '/* app */')
  mkdirSync(join(root, 'release/backend'), { recursive: true })
  mkdirSync(join(root, 'release/turn'), { recursive: true })
  writeFileSync(join(root, 'release/turn/assets.mjs'), 'export function sibTurnImage() { throw Error("fixture") }')
  writeFileSync(join(root, 'release/backend/postgres.cjs'), 'Test CLI')
  writeFileSync(join(root, 'release/backend/private.sqlite'), 'Not for distribution')
  const output = join(root, 'release')
  const previousServer = 'SibTrack-Server-1.2.9.zip'
  const previousSetup = 'SibTrack-Setup-1.2.9-x64.exe'
  writeFileSync(join(output, previousServer), 'old server')
  writeFileSync(join(output, previousSetup), 'old desktop')
  const expired = join(output, 'archive/v1.0.0_2000-01-01T00-00-00.000Z')
  mkdirSync(expired, { recursive: true })
  writeFileSync(join(expired, 'SibTrack-Server-1.0.0.zip'), 'expired')
  const before = readdirSync(output)
  const releaseEnv = { ...env, SIB_NO_PAUSE: '1', PORT: '0' }
  const run = (...args) => spawnSync(process.execPath, [shortcuts, 'release', ...args], {
    cwd: root, env: releaseEnv, windowsHide: true, encoding: 'utf8', timeout: 30000,
  })
  const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
  const failed = run()
  assert.equal(failed.status, 7, failed.stdout + failed.stderr)
  assert.equal(read('package.json').version, manifest.version)
  assert.deepEqual(read('package-lock.json'), lock)
  assert.deepEqual(readdirSync(output), before)
  assert.deepEqual(readdirSync(expired), ['SibTrack-Server-1.0.0.zip'])
  assert.ok(!existsSync(join(root, 'dist/version.json')))

  const occupied = join(output, 'SibTrack-HotUpdate-1.2.10.sibhot')
  writeFileSync(occupied, 'keep')
  const duplicate = run('desktop')
  assert.equal(duplicate.status, 1)
  assert.match(duplicate.stderr, /已存在，不会覆盖.*sibhot/)
  assert.equal(readFileSync(occupied, 'utf8'), 'keep')
  assert.equal(read('package.json').version, manifest.version)
  rmSync(occupied)

  const retry = run('backend')
  assert.equal(retry.status, 0, retry.stdout + retry.stderr)
  assert.match(retry.stderr, /v1\.2\.9 → v1\.2\.10 未能验证热更新兼容性/)
  assert.ok(existsSync(join(output, 'SibTrack-HotUpdate-1.2.10.sibhot')))
  assert.ok(!existsSync(join(output, previousServer)))
  assert.ok(existsSync(join(output, previousSetup)))
  assert.ok(!existsSync(expired))
  const [batch] = readdirSync(join(output, 'archive'))
  assert.deepEqual(readdirSync(join(output, 'archive', batch)), [previousServer])
  assert.equal(read('package.json').version, '1.2.10')
  assert.equal(read('package-lock.json').version, '1.2.10')
  assert.equal(read('package-lock.json').packages[''].version, '1.2.10')
  function extract(name) {
    const dir = join(root, name)
    execFileSync(path7za, ['x', join(root, 'release/SibTrack-Server-1.2.10.zip'), '-o' + dir])
    return dir
  }
  const dir = extract('解压目录 & server!')
  assert.deepEqual(readdirSync(dir).sort(), [
    'dist', 'postgres.cjs', 'runtime', 'server.cjs', 'server.env.example', 'start.bat',
  ])
  const ready = join(output, 'SibTrack-Server-1.2.10')
  assert.ok(retry.stdout.includes(join(ready, 'start.bat')))
  assert.deepEqual(readdirSync(ready, { recursive: true }).sort(), readdirSync(dir, { recursive: true }).sort())
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    assert.ok(readFileSync(file).equals(readFileSync(join(ready, relative(dir, file)))), file)
  }
  const launch = (vars = {}, cwd = dir) => {
    const windows = process.platform === 'win32'
    const result = spawnSync(windows ? 'cmd.exe' : process.execPath,
      windows ? ['/d', '/c', 'start.bat'] : ['server.cjs', '--start'], {
        cwd, windowsHide: true, encoding: 'utf8', timeout: 10000,
        env: { ...env, SIB_NO_PAUSE: '1', SIB_NO_BROWSER: '1', ...vars },
      })
    assert.ifError(result.error)
    return { status: result.status, output: result.stdout + result.stderr }
  }
  writeFileSync(join(dir, 'server.env'), 'PORT=99999\nSIB_DB="data folder/sib.sqlite"\n')
  assert.match(launch().output, /PORT/)
  assert.match(launch({ PORT: '0', SIB_DB: 'dist/data.sqlite' }).output, /dist/)
  assert.ok(!existsSync(join(dir, 'dist/data.sqlite.team')))
  const child = spawn(process.execPath, [join(dir, 'server.cjs')], {
    cwd: tmpdir(), env: { ...env, HOST: '127.0.0.1', PORT: '0', SIB_DB: ':memory:' }, timeout: 45000,
  })
  const exit = once(child, 'exit')
  try {
    const [line] = await Promise.race([
      once(child.stdout, 'data'),
      exit.then(() => { throw Error('服务端发布包未能启动') }),
    ])
    const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
    assert.equal(await (await fetch(url + '/team')).text(), page)
    assert.equal((await (await fetch(url + '/api/health')).json()).frontend, true)
    assert.equal((await (await fetch(url + '/version.json')).json()).version, '1.2.10')
    const port = new URL(url).port
    const again = launch({ PORT: port })
    assert.equal(again.status, 0, again.output)
    assert.match(again.output, /未启动新实例/)
    assert.ok(!existsSync(join(dir, 'data folder')))
    // Build both targets with the previous server still listening.
    releaseEnv.PORT = port
    scripts['desktop:installer'] = `node -e "require('fs').writeFileSync('release/SibTrack-Setup-1.2.11-x64.exe','test')" --`
    writeFileSync(join(root, 'package.json'), JSON.stringify({ ...read('package.json'), scripts }))
    const all = run()
    assert.equal(all.status, 0, all.stdout + all.stderr)
    assert.match(all.stdout, /v1\.2\.10 → v1\.2\.11 可热更新/)
    assert.match(all.stderr, /仍在运行 SibTrack 1\.2\.10，尚未切换到 1\.2\.11/)
    assert.ok(existsSync(join(output, 'SibTrack-Server-1.2.11.zip')))
    assert.ok(existsSync(join(output, 'SibTrack-HotUpdate-1.2.11.sibhot')))
    assert.ok(!existsSync(join(output, 'SibTrack-HotUpdate-1.2.10.sibhot')))
    assert.ok(!existsSync(ready))
    const archived = readdirSync(join(output, 'archive')).find(name => name.startsWith('v1.2.10_'))
    assert.ok(archived)
    assert.ok(existsSync(join(output, 'archive', archived, 'SibTrack-Server-1.2.10.zip')))
    assert.equal(read(join('release/archive', archived, 'SibTrack-Server-1.2.10/dist/version.json')).version, '1.2.10')
    assert.equal(read('release/SibTrack-Server-1.2.11/dist/version.json').version, '1.2.11')
    const upgrade = join(output, 'SibTrack-Server-1.2.11')
    const conflict = launch({ PORT: port, SIB_DB: 'data folder/sib.sqlite' }, upgrade)
    assert.equal(conflict.status, 1, conflict.output)
    assert.match(conflict.output, /端口 .* 已被占用/)
    assert.match(conflict.output, /正在运行 SibTrack 1\.2\.10.*启动 1\.2\.11/)
    assert.ok(!existsSync(join(upgrade, 'data folder')))
    rmSync(join(dir, 'dist/assets/test.js'))
    const incomplete = launch({ PORT: port })
    assert.equal(incomplete.status, 1)
    assert.match(incomplete.output, /dist/)
  } finally {
    child.kill()
    await exit
  }

  const existing = join(output, 'SibTrack-Server-1.2.12')
  mkdirSync(existing)
  writeFileSync(join(existing, 'server.env'), 'PORT=9999')
  const blocked = run('backend')
  assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr)
  assert.match(blocked.stderr, /已存在，不会覆盖/)
  assert.equal(readFileSync(join(existing, 'server.env'), 'utf8'), 'PORT=9999')
  assert.ok(!existsSync(existing + '.zip'))
  assert.equal(read('package.json').version, '1.2.11')
  assert.equal(read('package-lock.json').version, '1.2.11')

  // A changed server fingerprint must warn the publisher, even on a desktop-only release.
  const basePath = 'release/SibTrack-Server-1.2.11/dist/version.json'
  writeFileSync(join(root, basePath), JSON.stringify({ ...read(basePath), server: 'b'.repeat(64) }))
  scripts['desktop:installer'] = `node -e "require('fs').writeFileSync('release/SibTrack-Setup-1.2.12-x64.exe','test')" --`
  writeFileSync(join(root, 'package.json'), JSON.stringify({ ...read('package.json'), scripts }))
  const desktop = run('desktop')
  assert.equal(desktop.status, 0, desktop.stdout + desktop.stderr)
  assert.match(desktop.stderr, /v1\.2\.11 → v1\.2\.12 无法热更新。服务端或数据接口已变化/)
})
