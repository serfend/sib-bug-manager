import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openPostgres, postgresOptions } from '../../api/postgres/connection.mjs'
import { postgresAccounts } from '../../api/postgres/accounts.mjs'
import { eventTransport } from '../../api/postgres/team.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('PostgreSQL selection fails closed and does not print credentials', async () => {
  for (const value of ['', 'secret', 'sqlite:///db', 'postgres://u:secret@localhost/',
    'postgres://u:secret@localhost/db?host=other']) {
    await assert.rejects(openPostgres(value), (err) =>
      err.message.includes('SIB_TEAM_POSTGRES_URL') && !err.message.includes('secret'))
  }
  assert.equal(postgresOptions('postgres://u:p@localhost/db').ssl, false)
  assert.equal(postgresOptions('postgres://u:p@db.internal/db').ssl.rejectUnauthorized, true)
})

test('isolated PostgreSQL migrations, commit boundary and dedicated LISTEN', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  await assert.rejects(openPostgres(url.replace(/:[^:]+@/, ':wrong@')), /PostgreSQL: .+28P01/)
  const db = await openPostgres(url)
  try {
    const other = await openPostgres(url)
    assert.equal(other.cookieId, db.cookieId)
    await other.close()
    const committed = []
    await assert.rejects(db.write(async (tx) => {
      tx.afterCommit(() => committed.push('aborted'))
      await tx.query('SELECT 1/0').catch(() => {})
    }), /回滚/)
    await assert.rejects(db.write(async (tx) => {
      tx.afterCommit(() => committed.push('disconnected'))
      const { pid } = await tx.one('SELECT pg_backend_pid() AS pid')
      // Terminate just this transaction's own connection in our new temporary cluster.
      await db.write((other) => other.query('SELECT pg_terminate_backend($1,5000)', [pid]))
    }), /PostgreSQL/)
    const notification = Promise.withResolvers()
    const transport = eventTransport(db)
    const stop = await transport.listen(notification.resolve)
    await assert.rejects(db.write(async (tx) => {
      tx.afterCommit(() => committed.push('no'))
      await tx.query("INSERT INTO projects(id,name) VALUES (100,'discarded')")
      throw Error('rollback')
    }))
    await db.write(async (tx) => {
      tx.afterCommit(async () => {
        committed.push(await db.read((read) => read.all('SELECT name FROM projects')))
      })
      await tx.query("INSERT INTO projects(id,name) VALUES (101,'kept')")
      tx.afterCommit(() => transport.publish('committed'))
    })
    assert.deepEqual(committed, [[{ name: 'kept' }]])
    assert.equal(await notification.promise, 'committed')
    await stop()
    await db.listen(() => {})
    await db.write((tx) => tx.query('DELETE FROM projects WHERE id=101'))
    const accounts = postgresAccounts(db)
    const credentials = { login: 'admin', name: '管理员', salt: 'test', hash: Buffer.from('test') }
    const session = { previous: '', digest: 'admin', expires: Date.now() + 60000 }
    const id = await accounts.register({ ...credentials, first: true, project: 'Test' }, session)
    assert.equal((await accounts.current('admin')).id, id)
    await accounts.createInvite('admin', {
      project: 1, role: '开发工程师', code: 'invite', expires: session.expires,
    })
    const results = await Promise.allSettled(['a', 'b'].map((name) =>
      accounts.register({ ...credentials, login: name, name, code: 'invite' }, { ...session, digest: name })))
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(results.find((r) => r.status === 'rejected').reason.status, 403)
    assert.equal(await transport.version(), 2)
    assert.deepEqual(await accounts.invites('admin'), [])
    await db.write((tx) => tx.query('DELETE FROM migrations WHERE version=2'))
    await assert.rejects(openPostgres(url), /不兼容/)
    await assert.rejects(openPostgres(url, { migrate: false }), /不兼容/)
    await db.write((tx) => tx.query('INSERT INTO migrations(version) VALUES (2)'))
    await db.write((tx) => tx.query('INSERT INTO migrations(version) VALUES (9999)'))
    await assert.rejects(openPostgres(url), /不兼容/)
  } finally {
    await db.close()
    await db.close()
  }
})
