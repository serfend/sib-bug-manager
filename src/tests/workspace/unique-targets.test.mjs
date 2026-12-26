import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../../api/store.mjs'
import { roles } from '../../shared/workspace.mjs'

function fixture(t) {
  const store = openStore(':memory:')
  t.after(store.close)
  store.set('members', [{ id: 1, name: '管理员', role: roles[0], projects: [] }])
  store.set('projects', [{ id: 1, name: '客户端' }])
  const targets = ['第一条', '第二条'].map((title) => ({
    id: store.mutate({ actor: 1, kind: 'create', project: 1, fields: { title } }),
    rev: 1,
  }))
  const mutate = (change) => store.mutate({ actor: 1, targets, ...change })
  // SQLite counts even rolled-back writes, so a rollback alone cannot pass this check.
  const writes = store.db.prepare('SELECT total_changes() AS n')
  const before = writes.get().n
  const snapshot = store.snapshot()
  function reject(change, message) {
    assert.throws(() => mutate(change), { status: 400, message })
    assert.equal(writes.get().n, before)
    assert.deepEqual(store.snapshot(), snapshot)
  }
  return { targets, mutate, reject, getIssue: store.getIssue }
}

for (const change of [
  { kind: 'edit', fields: { priority: 0 } },
  { kind: 'comment', text: '确认' },
  { kind: 'watch', watch: false },
]) {
  test(`${change.kind} rejects repeated issue IDs before writing, regardless of revision`, (t) => {
    const { targets, reject } = fixture(t)
    const [first, second] = targets
    for (const rev of [first.rev, first.rev + 1]) {
      reject({ ...change, targets: [first, second, { id: first.id, rev }] }, /缺陷.*重复/)
    }
  })
}

test('an invalid final target is rejected before writing the first issue', (t) => {
  const { targets, reject } = fixture(t)
  for (const target of [null, {}, { id: '1' }, { id: 0 }, { id: -1 }, { id: 1.5 }, { id: 2 ** 53 }]) {
    reject({ kind: 'comment', text: '确认', targets: [targets[0], target] }, /缺陷编号无效/)
  }
})

test('distinct targets each receive one edit, one comment and the watch change', (t) => {
  const { targets, mutate, getIssue } = fixture(t)
  mutate({ kind: 'edit', fields: { priority: 0 } })
  mutate({ kind: 'comment', text: '确认' })
  mutate({ kind: 'watch', watch: false })
  for (const { id } of targets) {
    const issue = getIssue(id)
    assert.equal(issue.priority, 0)
    assert.equal(issue.rev, 2)
    assert.equal(issue.history.length, 3)
    assert.equal(issue.history.at(-1).text, '确认')
    assert.deepEqual(issue.followers, [])
  }
})
