import assert from 'node:assert/strict'
import test from 'node:test'
import { selectChannels, serverOrigin } from '../../../app-builder/build.mjs'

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
