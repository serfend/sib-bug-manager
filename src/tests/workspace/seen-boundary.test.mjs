import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openSqliteRepository } from '../../api/sqlite/sqlite-repository.mjs'
import { createWorkspaceService } from '../../api/workspace/workspace-service.mjs'

function fixture(t) {
  const repo = openSqliteRepository(':memory:')
  t.after(repo.close)
  repo.saveMembers([{ id: 1 }, { id: 2 }])
  const { mutate } = createWorkspaceService(repo, { now: () => 300 })
  return { mutate, seen: repo.listSeen }
}

test('seen keeps the clicked boundary across delayed writes and still accepts legacy clients', (t) => {
  const { mutate, seen } = fixture(t)
  mutate({ actor: 1, kind: 'seen', through: 200 })
  mutate({ actor: 2, kind: 'seen' })
  mutate({ actor: 1, kind: 'seen', through: 100 })
  assert.deepEqual(seen(), { 1: 200, 2: 300 })
})

test('invalid or future seen boundaries never fall back to the server clock', (t) => {
  const { mutate, seen } = fixture(t)
  for (const through of [null, false, '200', -1, 1.5, NaN, Infinity, 301]) {
    assert.throws(() => mutate({ actor: 1, kind: 'seen', through }), { status: 400 })
  }
  assert.deepEqual(seen(), {})
  mutate({ actor: 1, kind: 'seen', through: 300 })
  assert.deepEqual(seen(), { 1: 300 })
})
