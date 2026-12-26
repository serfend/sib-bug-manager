import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { applyMigrations } from '../../api/sqlite/migrations.mjs'

test('SQLite applies only missing migrations, atomically, in version order', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const version = () => db.prepare('PRAGMA user_version').get().user_version
  const upgrade = (steps) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      applyMigrations(db, steps)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const first = (db) => db.exec('CREATE TABLE sample (id INTEGER PRIMARY KEY)')
  const second = (db) => db.exec('INSERT INTO sample VALUES (1)')
  const fail = () => {
    assert.equal(version(), 2)
    throw Error('interrupted')
  }
  upgrade([first])
  assert.throws(() => upgrade([first, second, fail]), /interrupted/)
  assert.equal(version(), 1)
  assert.deepEqual(db.prepare('SELECT id FROM sample').all(), [])
  upgrade([first, second])
  upgrade([first, second])
  assert.equal(version(), 2)
  assert.equal(db.prepare('SELECT id FROM sample').get().id, 1)
  assert.throws(() => upgrade([first]), /版本/)
  assert.equal(version(), 2)
})
