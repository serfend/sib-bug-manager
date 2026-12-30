import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createTurn } from '../../api/turn/service.mjs'

test('managed TURN persists a remote selection and never sends the signing secret to clients', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-turn-state-'))
  const filename = join(dir, 'app.team')
  const path = filename + '.turn.json'
  const external = process.env.SIB_CHAT_ICE_SERVERS
  const override = process.env.SIB_TURN_FILE
  delete process.env.SIB_CHAT_ICE_SERVERS
  delete process.env.SIB_TURN_FILE
  t.after(() => {
    if (external === undefined) delete process.env.SIB_CHAT_ICE_SERVERS
    else process.env.SIB_CHAT_ICE_SERVERS = external
    if (override !== undefined) process.env.SIB_TURN_FILE = override
    rmSync(dir, { recursive: true, force: true })
  })
  const open = () => createTurn({ filename, host: '127.0.0.1' })
  const active = { kind: 'ssh', address: '192.0.2.12', bind: '0.0.0.0', port: 3478, secret: 'a'.repeat(64), platform: 'linux-amd64' }
  writeFileSync(path, JSON.stringify({ revision: 1, active, pending: { ...active, kind: 'agent', secret: 'b'.repeat(64) } }))
  const first = open()
  assert.equal((await first.status()).pending.secret, undefined)
  await first.change('cancel', { revision: 1 })
  await first.close()
  const second = open()
  const status = await second.status()
  assert.equal(status.revision, 2)
  assert.equal(status.active.secret, undefined)
  assert.equal(status.pending, null)
  const [stun, relay] = await second.servers(5, 7)
  assert.equal(stun.urls, 'stun:192.0.2.12:3478')
  assert.equal(relay.urls[1], 'turn:192.0.2.12:3478?transport=tcp')
  const ttl = Number(relay.username.split(':')[0]) - Math.floor(Date.now() / 1000)
  assert.ok(ttl >= 3898 && ttl <= 3900)
  assert.equal(relay.credential, createHmac('sha1', active.secret).update(relay.username).digest('base64'))
  assert.notEqual((await second.servers(6, 7))[1].username, relay.username)
  await second.close()

  writeFileSync(path, '{')
  const damaged = open()
  assert.deepEqual(await damaged.servers(5, 7), [])
  assert.throws(() => damaged.status(), { status: 503 })
  assert.equal(readFileSync(path, 'utf8'), '{')
  await damaged.close()
  process.env.SIB_CHAT_ICE_SERVERS = '[]'
  const other = open()
  assert.equal((await other.status()).external, true)
  assert.deepEqual(await other.servers(5, 7), [])
  await assert.rejects(other.change('local', { revision: 0 }), { status: 409 })
  await other.close()
})
