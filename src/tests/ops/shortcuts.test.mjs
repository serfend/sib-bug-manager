import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { startService } from '../../api/service.mjs'

const root = resolve(import.meta.dirname, '../../..')
const windows = process.platform === 'win32'
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^SIB_/i.test(name)))

function shortcut(task, args, variables = {}, input = '') {
  // On Windows launch the real BAT from outside the project root.
  const child = spawnSync(windows ? 'cmd.exe' : process.execPath, windows
    ? ['/d', '/c', '..\\scripts\\' + task + '.bat', ...args]
    : ['src/tools/shortcuts.mjs', ...(task === 'menu' ? [] : [task]), ...args], {
    cwd: windows ? join(root, 'docs') : root,
    env: { ...env, SIB_NO_PAUSE: '1', ...variables },
    windowsHide: true, encoding: 'utf8', input, timeout: 15000,
  })
  assert.ifError(child.error)
  return { status: child.status, output: child.stdout + child.stderr }
}

test('client checks honor both explicit flags and switches consumed by npm.ps1', () => {
  const urls = { SIB_DEV_SERVER_URL: 'https://dev.test', SIB_PROD_SERVER_URL: 'https://prod.test' }
  const direct = shortcut('release', ['clients', '--check', '--no-pause'], urls)
  assert.equal(direct.status, 0, direct.output)
  assert.match(direct.output, /-prod\.ipa/)
  const local = shortcut('release', ['clients'], {
    ...urls, npm_lifecycle_event: 'release:clients', npm_config_check: 'true', npm_config_skip_ipa: 'true',
  })
  assert.equal(local.status, 0, local.output)
  assert.match(local.output, /-dev\.apk/)
  assert.match(local.output, /-prod\.exe/)
  assert.doesNotMatch(local.output, /\.ipa/)
})

test('database shortcuts reject missing targets and cancel without printing credentials', () => {
  const missing = shortcut('db-migrate', ['init'])
  assert.equal(missing.status, 1)
  assert.match(missing.output, /SIB_TEAM_POSTGRES_URL/)
  const cancel = shortcut('menu', [], {
    SIB_TEAM_POSTGRES_URL: 'postgresql://operator:fake-password@127.0.0.1:1/empty',
  }, '9\n1\nNO\n')
  assert.equal(cancel.status, 1)
  assert.match(cancel.output, /127\.0\.0\.1:1\/empty/)
  assert.doesNotMatch(cancel.output, /operator|fake-password|postgresql:\/\//)
  assert.match(cancel.output, /未执行迁移/)
})

test('SQLite shortcuts handle spaces, preserve snapshots and require confirmation for attachment copies', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-shortcuts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  const base = join(dir, '测试 数据.sqlite')
  const snapshot = join(dir, '团队 备份.sqlite')
  const files = join(dir, 'private files')
  const previousRoot = process.env.SIB_ATTACHMENT_ROOT
  delete process.env.SIB_ATTACHMENT_ROOT
  try {
    const service = await startService({ filename: base, port: 0 })
    await service.close()
  } finally {
    if (previousRoot !== undefined) process.env.SIB_ATTACHMENT_ROOT = previousRoot
  }
  const backup = () => shortcut('db-backup', [snapshot], { SIB_DB: base })
  const first = backup()
  assert.equal(first.status, 0, first.output)
  assert.ok(existsSync(snapshot))
  assert.equal(backup().status, 1)
  const migrate = (action, input) => shortcut('db-migrate', [action, snapshot], {
    SIB_ATTACHMENT_ROOT: files,
  }, input)
  assert.equal(migrate('attachments-copy', 'NO\n').status, 1)
  assert.ok(!existsSync(files))
  const copy = migrate('attachments-copy', 'YES\n')
  assert.equal(copy.status, 0, copy.output)
  assert.ok(existsSync(files))
  const verify = migrate('attachments-verify')
  assert.equal(verify.status, 0, verify.output)
})
