import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { stop } from 'esbuild'
import { releaseClients, selectChannels, serverOrigin } from '../../../app-builder/build.mjs'
import { prepareJob } from '../../../app-builder/ipa/build.mjs'
import { connectWorkspace } from '../../desktop/main/workspace.mjs'

test('client entry points select the requested matrix and accept only HTTPS origins', () => {
  assert.deepEqual(selectChannels('clients', ['--no-pause', '--skip-ipa']), {
    profiles: ['dev', 'prod'], channels: ['apk', 'exe'], check: false,
  })
  assert.deepEqual(selectChannels('ipa', ['prod', '--check']), {
    profiles: ['prod'], channels: ['ipa'], check: true,
  })
  assert.deepEqual(selectChannels('exe', []).profiles, ['dev'])
  for (const [target, flags] of [['clients', ['prod']], ['exe', ['dev', 'prod']], ['ipa', ['--skip-ipa']],
    ['apk', ['staging']], ['clients', ['--skip-ios']]]) {
    assert.throws(() => selectChannels(target, flags), /用法/)
  }
  assert.equal(serverOrigin('https://TEAM.test:443/'), 'https://team.test')
  assert.equal(serverOrigin('https://team.test:8443'), 'https://team.test:8443')
  for (const url of [null, '', 'http://localhost', 'file:///tmp', 'https://a:b@team.test',
    'https://team.test/team', 'https://team.test?token=secret', 'https://team.test/#', 'https://team.test/..']) {
    assert.throws(() => serverOrigin(url, 'URL'), error => /HTTPS/.test(error.message) && !/secret/.test(error.message))
  }
})

test('a pinned desktop channel never changes workspace or falls back to local SQLite', async t => {
  const channel = { profile: 'dev', serverUrl: 'https://test.example.invalid' }
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.origin, channel.serverUrl)
    return Response.json({ service: 'SibTrack', protocol: 1, teamOnly: true, frontend: true })
  })
  assert.deepEqual(await connectWorkspace('', channel), { url: channel.serverUrl })
  fetch.mock.mockImplementation(async () => { throw Error('offline', { cause: { code: 'ECONNREFUSED' } }) })
  await assert.rejects(connectWorkspace('', channel), /连接工作空间失败/)
  await assert.rejects(connectWorkspace('', {}), /缺少客户端服务地址/)
  await assert.rejects(connectWorkspace('', { serverUrl: 'http://127.0.0.1' }), /HTTPS/)
})

test('the iOS job only receives iOS source, icons and public client metadata', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-ios-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  prepareJob(dir, [{ profile: 'dev', serverUrl: 'https://dev.test', password: 'private', windows: 'unused' }])
  assert.deepEqual(readdirSync(dir).sort(), ['.github', 'SibTrack.swift', 'clients.json', 'dev.png', 'package.mjs'])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'clients.json'))), [
    { profile: 'dev', serverUrl: 'https://dev.test' },
  ])
})

test('all six clients commit one minor version only after the last artifact succeeds', t => {
  const previous = process.cwd()
  const root = mkdtempSync(join(tmpdir(), 'sib client release '))
  const product = 'app-builder/common/product.json'
  const env = ['SIB_DEV_SERVER_URL', 'SIB_PROD_SERVER_URL', 'SIB_HOT_SIGNING_KEY']
  const old = env.map(key => process.env[key])
  t.after(async () => {
    process.chdir(previous)
    // The route bundler's worker inherits the temporary cwd on Windows.
    await stop()
    env.forEach((key, i) => {
      if (old[i] === undefined) delete process.env[key]
      else process.env[key] = old[i]
    })
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  })
  process.chdir(root)
  process.env.SIB_DEV_SERVER_URL = 'https://dev.test'
  process.env.SIB_PROD_SERVER_URL = 'https://prod.test'
  delete process.env.SIB_HOT_SIGNING_KEY
  const pkg = { name: 'fixture', version: '1.2.9' }
  writeFileSync('package.json', JSON.stringify(pkg))
  writeFileSync('package-lock.json', JSON.stringify({ ...pkg, packages: { '': pkg }, lockfileVersion: 3 }))
  mkdirSync('app-builder/common', { recursive: true })
  copyFileSync(resolve(previous, product), product)
  const read = file => JSON.parse(readFileSync(file))
  const initial = read(product)
  mkdirSync('dist/assets', { recursive: true })
  writeFileSync('dist/index.html', '<script src="/assets/test.js"></script>')
  writeFileSync('dist/assets/test.js', '/* app */')
  const npm = args => args === 'build:frontend' ? undefined : process.platform === 'win32'
    ? execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd', ...args])
    : execFileSync('npm', args)
  const artifact = channel => (stage, clients) => {
    for (const client of clients) {
      assert.equal(client.version, '1.3.0')
      assert.equal(client.serverUrl, 'https://' + client.profile + '.test')
      assert.equal(client.buildNumber, initial.build_number + 1)
      assert.equal(client.ios.endsWith('.dev'), client.profile === 'dev')
      writeFileSync(join(stage, client.base + '.' + channel), client.name)
    }
  }
  const builders = { apk: artifact('apk'), exe: artifact('exe'), ipa: () => {} }
  const run = () => releaseClients('clients', [], npm, builders)
  assert.throws(run, /缺少有效产物.*ipa/)
  assert.equal(readdirSync('dist').includes('version.json'), false)
  assert.deepEqual(readdirSync('release'), [])
  assert.deepEqual(read(product), initial)
  assert.equal(read('package.json').version, '1.2.9')
  assert.equal(read('package-lock.json').version, '1.2.9')
  builders.ipa = artifact('ipa')
  run()
  assert.deepEqual(readdirSync('app-builder/dist').sort(), ['SibTrack-HotUpdate-1.3.0.sibhot', ...['dev', 'prod'].flatMap(p =>
    ['apk', 'exe', 'ipa'].map(ext => initial.artifact_base_name + '-v1.3.0-' + p + '.' + ext))].sort())
  assert.equal(read('dist/version.json').version, '1.3.0')
  assert.equal(read('package.json').version, '1.3.0')
  assert.equal(read('package-lock.json').packages[''].version, '1.3.0')
  assert.equal(read(product).build_number, initial.build_number + 1)
  assert.deepEqual(read(product).release_versions, [...initial.release_versions, '1.3.0'])
})
