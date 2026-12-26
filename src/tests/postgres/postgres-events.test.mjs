import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { openPostgres } from '../../api/postgres/connection.mjs'
import { eventTransport, teamWriter } from '../../api/postgres/team.mjs'
import { openWorkspaceEvents } from '../../api/sync/workspace-events.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function until(condition) {
  const deadline = Date.now() + 5000
  while (!await condition()) {
    assert.ok(Date.now() < deadline, 'timed out waiting for PostgreSQL listener')
    await delay(20)
  }
}

test('PostgreSQL event recovery after a real LISTEN connection loss, rollback and silent commit', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const writer = await openPostgres(url)
  const reader = await openPostgres(url)
  const write = teamWriter(writer)
  const transport = eventTransport(writer)
  const observed = []
  const warnings = []
  // Only inspect the dedicated listener in this test's newly initialized cluster.
  const listener = () => writer.read((tx) => tx.one(`
    SELECT pid FROM pg_stat_activity WHERE datname=current_database()
    AND application_name='SibTrack' AND query='LISTEN sibtrack_changes' AND state='idle'`))
  let bus
  try {
    bus = await openWorkspaceEvents({
      transport: eventTransport(reader),
      pollMs: 60000,
      retryMs: 200,
      warn: (message) => warnings.push(message),
      notify: async () => observed.push(await transport.version()),
    })
    await until(listener)
    await assert.rejects(write(async (tx) => {
      await tx.query("INSERT INTO projects(name) VALUES ('private')")
      tx.afterCommit(() => transport.publish('rolled-back'))
      throw Error('rollback')
    }))
    assert.equal(await transport.version(), 0)
    await write(async (tx) => {
      await tx.query("INSERT INTO projects(name) VALUES ('test')")
      tx.afterCommit(() => transport.publish('committed'))
    })
    await until(() => observed.length === 1)
    const { pid } = await listener()
    await writer.write((tx) => tx.query('SELECT pg_terminate_backend($1)', [pid]))
    await until(() => warnings.length > 0)
    await write((tx) => tx.query("UPDATE projects SET name='updated'"))
    await until(() => observed.length === 2)
    assert.notEqual((await listener()).pid, pid)
    assert.deepEqual(observed, [1, 2])
    await bus.close()
    await until(async () => !await listener())

    bus = await openWorkspaceEvents({
      transport: eventTransport(reader),
      pollMs: 50,
      notify: async () => observed.push(await transport.version()),
    })
    await until(listener)
    // No NOTIFY at all, as if the writer exited immediately after commit.
    await write((tx) => tx.query("UPDATE projects SET name='no-hint'"))
    await until(() => observed.length === 3)
    assert.deepEqual(observed, [1, 2, 3])
  } finally {
    await bus?.close()
    await Promise.all([writer.close(), reader.close()])
  }
})
