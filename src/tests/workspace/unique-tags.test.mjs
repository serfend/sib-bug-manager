import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixtureStore } from '../fixtures/store.mjs'
import { tags } from '../../shared/workspace.mjs'

function fixture(t) {
  const store = fixtureStore()
  t.after(store.close)
  const { mutate, getIssue } = store
  const create = (tags) => mutate({ actor: 1, kind: 'create', project: 1, fields: { title: '示例', tags } })
  const edit = (issue, fields) => mutate({ actor: 1, kind: 'edit', targets: [issue], fields })
  return { create, edit, getIssue }
}

test('unique tags keep their submitted order on create and edit, including in history', (t) => {
  const { create, edit, getIssue } = fixture(t)
  const id = create([2, 0, 1])
  const issue = getIssue(id)
  assert.deepEqual(issue.tags, [2, 0, 1])
  edit(issue, { tags: [1, 2, 0] })
  const edited = getIssue(id)
  assert.deepEqual(edited.tags, [1, 2, 0])
  assert.equal(edited.history.at(-1).action, `将标签修改为 ${tags[1]}、${tags[2]}、${tags[0]}`)
  edit(edited, { tags: [] })
  assert.deepEqual(getIssue(id).tags, [])
})

test('tag change summaries list each label once while storage preserves its positions', (t) => {
  const { create, edit, getIssue } = fixture(t)
  const issue = getIssue(create([1]))
  edit(issue, { tags: [2, 0, 2] })
  const edited = getIssue(issue.id)
  assert.deepEqual(edited.tags, [2, 0, 2])
  assert.equal(edited.history.at(-1).action, `将标签修改为 ${tags[2]}、${tags[0]}`)
})

test('editing another field leaves legacy duplicate tags untouched', (t) => {
  const { create, edit, getIssue } = fixture(t)
  const id = create([2, 0, 2])
  const issue = getIssue(id)
  edit(issue, { title: '新标题' })
  const edited = getIssue(id)
  assert.equal(edited.title, '新标题')
  assert.deepEqual(edited.tags, [2, 0, 2])
  assert.deepEqual(edited.history.slice(0, -1), issue.history)
  assert.doesNotMatch(edited.history.at(-1).action, /标签/)
})
