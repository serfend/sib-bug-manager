import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { selectChannels, serverOrigin } from '../../../app-builder/build.mjs'
import { prepareJob } from '../../../app-builder/ipa/build.mjs'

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

test('the iOS job only receives iOS source, icons and public client metadata', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-ios-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  prepareJob(dir, [{ profile: 'dev', serverUrl: 'https://dev.test', password: 'private', windows: 'unused' }])
  assert.deepEqual(readdirSync(dir).sort(), ['.github', 'SibTrack.swift', 'clients.json', 'dev.png', 'package.mjs'])
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'clients.json'))), [
    { profile: 'dev', serverUrl: 'https://dev.test' },
  ])
})
