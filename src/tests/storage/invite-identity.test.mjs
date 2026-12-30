import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { openStore } from '../../api/store.mjs'
import { roles } from '../../shared/workspace.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

function temporaryFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sib-invite-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'team.sqlite')
}

function create(accounts, code, expires = Date.now() + 60000) {
  return accounts.createInvite('admin', { code, project: 1, role: roles[1], expires })
}

test('a stale revoke from another SQLite connection cannot delete a replacement invite', (t) => {
  const file = temporaryFile(t)
  const first = fixtureStore(file)
  const second = openStore(file)
  try {
    const a = sqliteAccounts(first)
    const b = sqliteAccounts(second)
    const old = create(a, 'old')
    const stale = b.invites()[0]
    a.revoke('admin', old)
    const next = create(a, 'new')
    b.revoke('admin', stale.id)
    assert.equal(a.invite('new')?.id, next)
    assert.ok(next > old)
    b.revoke('admin', next)
    assert.ok(create(b, 'another') > next)
  } finally {
    second.close()
    first.close()
  }
})

test('legacy invites retain their IDs and the highest ID survives immediate revocation and restart', (t) => {
  const file = temporaryFile(t)
  const store = fixtureStore(file)
  const expires = Date.now() + 60000
  try {
    store.db.exec(`
      CREATE TABLE invites (
        id INTEGER PRIMARY KEY, digest TEXT UNIQUE NOT NULL, project INTEGER NOT NULL, role TEXT NOT NULL,
        expires INTEGER NOT NULL
      )
    `)
    const insert = store.db.prepare('INSERT INTO invites VALUES (?,?,1,?,?)')
    insert.run(7, 'keep', roles[1], expires)
    insert.run(42, 'remove', roles[1], expires)
    sqliteAccounts(store).revoke('admin', 42)
  } finally {
    store.close()
  }
  const reopened = openStore(file)
  try {
    const accounts = sqliteAccounts(reopened)
    assert.ok(create(accounts, 'later') > 42)
    assert.deepEqual({ ...accounts.invite('keep') }, {
      id: 7, digest: 'keep', project: 1, role: roles[1], expires, invitee: null, login: null,
    })
  } finally {
    reopened.close()
  }
})

test('allocation includes expired rows before cleanup and never recycles accepted invites', (t) => {
  const store = fixtureStore()
  t.after(() => store.close())
  const accounts = sqliteAccounts(store)
  store.db.prepare("INSERT INTO invites(id,digest,project,role,expires) VALUES (50,'expired',1,?,0)").run(roles[1])
  const accepted = create(accounts, 'join')
  assert.ok(accepted > 50)
  assert.equal(store.db.prepare('SELECT 1 FROM invites WHERE id=50').get(), undefined)
  accounts.register({
    login: 'member', name: 'member', salt: 'test', hash: Buffer.from('test'), code: 'join',
  }, { digest: 'member', previous: '', expires: Date.now() + 60000 })
  assert.equal(accounts.invite('join'), undefined)
  assert.ok(create(accounts, 'after') > accepted)
})

test('failed invite creation rolls back cleanup and allocation', (t) => {
  const store = fixtureStore()
  t.after(() => store.close())
  const accounts = sqliteAccounts(store)
  create(accounts, 'taken')
  const expired = create(accounts, 'expired', 0)
  assert.throws(() => create(accounts, 'taken'), /UNIQUE/)
  assert.equal(store.db.prepare('SELECT digest FROM invites WHERE id=?').get(expired).digest, 'expired')
  assert.equal(create(accounts, 'next'), expired + 1)
})

test('SQLite invite IDs stop at the PostgreSQL integer limit even after revocation', (t) => {
  const store = fixtureStore()
  t.after(() => store.close())
  const accounts = sqliteAccounts(store)
  const limit = 2_147_483_647
  store.db.prepare("INSERT INTO invites(id,digest,project,role,expires) VALUES (?,'high',1,?,?)")
    .run(limit - 1, roles[1], Date.now() + 60000)
  assert.equal(create(accounts, 'last'), limit)
  accounts.revoke('admin', limit)
  assert.throws(() => create(accounts, 'overflow'), { status: 409 })
  assert.equal(accounts.invite('overflow'), undefined)
  assert.equal(accounts.invite('high').id, limit - 1)
})

test('an expired preset releases both fields before the next invite cleanup', (t) => {
  const store = fixtureStore()
  t.after(() => store.close())
  const accounts = sqliteAccounts(store)
  create(accounts, 'ordinary')
  accounts.createInvite('admin', {
    code: 'expired', project: 1, role: roles[1], expires: 0, invitee: '新同事', login: 'reserved',
  })
  assert.equal(accounts.preview('expired'), undefined)
  accounts.register({
    code: 'ordinary', name: '新同事', login: 'reserved', salt: 'test', hash: Buffer.from('test'),
  }, { digest: 'registered', previous: '', expires: Date.now() + 60000 })
  assert.equal(accounts.current('registered').name, '新同事')
})
