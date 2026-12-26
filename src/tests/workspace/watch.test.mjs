import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openSqliteRepository } from '../../api/sqlite/sqlite-repository.mjs'
import { createWorkspaceService } from '../../api/workspace/workspace-service.mjs'
import { roles } from '../../shared/workspace.mjs'

function fixture(t) {
  const repository = openSqliteRepository(':memory:')
  t.after(repository.close)
  repository.saveProjects([{ id: 1, name: '一组' }, { id: 2, name: '二组' }])
  repository.saveMembers([
    { id: 1, name: '管理员', role: roles[0], projects: [] },
    { id: 2, name: '开发', role: roles[1], projects: [1] },
    { id: 3, name: '测试', role: roles[2], projects: [1] },
  ])
  let time = 100
  const { mutate, snapshot } = createWorkspaceService(repository, { now: () => ++time })
  const create = (project = 1) => mutate({ kind: 'create', actor: 1, project, fields: { title: '示例' } })
  const watch = (actor, value, ...ids) =>
    mutate({ kind: 'watch', actor, watch: value, targets: ids.map((id) => ({ id })) })
  const save = t.mock.method(repository.issueChanges, 'saveIssue')
  const savedIds = () => save.mock.calls.map((call) => call.arguments[0].id)
  return { create, watch, savedIds, snapshot, getIssue: repository.getIssue }
}

test('retrying watch and unwatch preserves follower order and skips redundant saves', (t) => {
  const { create, watch, savedIds, getIssue } = fixture(t)
  const id = create()
  const original = getIssue(id)
  watch(2, true, id)
  watch(3, true, id)
  watch(2, true, id)
  assert.deepEqual(getIssue(id), { ...original, followers: [1, 2, 3] })
  assert.deepEqual(savedIds(), [id, id])

  watch(2, false, id)
  watch(2, false, id)
  assert.deepEqual(getIssue(id), { ...original, followers: [1, 3] })
  assert.deepEqual(savedIds(), [id, id, id])
})

test('mixed watch and unwatch batches save only changed issues, including after a no-op', (t) => {
  const { create, watch, savedIds, getIssue } = fixture(t)
  const first = create()
  const second = create()
  const before = [getIssue(first), getIssue(second)]
  watch(2, true, first)
  watch(2, true, first, second)
  assert.deepEqual(savedIds(), [first, second])
  assert.deepEqual([getIssue(first), getIssue(second)], before.map((issue) => ({ ...issue, followers: [1, 2] })))

  watch(2, false, second)
  watch(2, false, second, first)
  assert.deepEqual(savedIds(), [first, second, second, first])
  assert.deepEqual([getIssue(first), getIssue(second)], before)
})

test('watch validates no-ops and rolls back earlier changes on a late inaccessible target', (t) => {
  const { create, watch, snapshot } = fixture(t)
  const first = create()
  const second = create()
  const hidden = create(2)
  watch(2, true, first)
  const before = snapshot()
  assert.throws(() => watch(2, 1, first), { status: 400 })
  assert.throws(() => watch(2, undefined, second), { status: 400 })
  assert.throws(() => watch(2, false, first, second, hidden), { status: 404 })
  assert.deepEqual(snapshot(), before)
})
