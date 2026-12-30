import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tagGroups, tagPage, tagScope, tagsFor, tagTitle, validTagCatalog } from '../../shared/issue-tags.mjs'
import { validSharedView } from '../../shared/view-schema.mjs'
import { committedChange } from '../../api/sync/workspace-sync.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

const fields = { name: '射频', color: '#008799', parentId: 6, description: '天线' }
const add = { kind: 'tag', action: 'save', rev: 0, actor: 1, project: 1, fields }

test('project tags preserve legacy IDs and aggregate children once without rewriting defects', (t) => {
  const store = fixtureStore()
  t.after(store.close)
  const tags = tagsFor()
  const groups = tagGroups(tags)
  assert.deepEqual(groups.map(({ root }) => root.name), ['电子', '结构', '工艺'])
  assert.deepEqual(groups[0].children.map((tag) => tag.name), ['PCBA硬件', '底软', '低功耗蓝牙'])
  assert.deepEqual(tagScope(tags, [7, 8, 7, 6]), [7, 8, 6])
  const id = store.mutate(add)
  assert.deepEqual(committedChange(add, id), { directory: true })
  const create = { kind: 'create', actor: 2, project: 1, fields: { title: '测试', tags: [id, 0] } }
  assert.throws(() => store.mutate({ ...create, project: 2 }), /标签/)
  const issueId = store.mutate(create)
  const view = { page: tagPage(id), filters: { tag: id }, mode: '列表', q: '', sort: 'updated',
    asc: false, hidden: [], compact: false, size: 10 }
  store.mutate({ ...add, id, rev: 1, fields: { ...fields, name: '射频调试', parentId: 11 } })
  const [project, other] = store.getProjects()
  assert.ok(validTagCatalog(project.tagCatalog))
  assert.ok(validSharedView(view, project))
  assert.ok(!validSharedView(view, other))
  assert.ok(!validSharedView({ ...view, filters: { tag: 7 } }, project))
  assert.equal(tagTitle(view.page, project.tagCatalog), '射频调试')
  assert.deepEqual(store.getIssue(issueId).tags, [id, 0])
  assert.equal(tagsFor(project.tagCatalog)[0].name, '线上问题')
  const archive = { ...add, id, rev: 2, action: 'archive' }
  store.mutate(archive)
  assert.throws(() => store.mutate(create), /归档/)
  assert.ok(validSharedView(view, store.getProjects()[0]))
  store.mutate({ kind: 'edit', actor: 2, targets: [store.getIssue(issueId)], fields: { tags: [id, 10] } })
  assert.match(store.getIssue(issueId).history.at(-1).action, /射频调试、结构/)
  store.mutate({ ...archive, action: 'restore', rev: 3 })
  assert.ok(store.mutate(create))
})

test('only admins can change a current catalog; invalid names, colors and hierarchy are rejected', (t) => {
  const store = fixtureStore()
  t.after(store.close)
  const { mutate } = store
  assert.throws(() => mutate({ ...add, actor: 2 }), { status: 403 })
  for (const patch of [{ name: '  ' }, { name: ' PCBA硬件 ' }, { name: 'a、b' }, { color: 'none' },
    { parentId: 0 }, { parentId: 7 }, { parentId: 12 }, { parentId: 99 }]) {
    assert.throws(() => mutate({ ...add, fields: { ...fields, ...patch } }), { status: 400 })
  }
  assert.throws(() => mutate({ ...add, id: 6, fields: { ...fields, parentId: 11 } }), /子标签/)
  assert.throws(() => mutate({ ...add, id: 6, action: 'archive' }), /子标签/)
  assert.throws(() => mutate({ ...add, id: 1 }), /标签/)
  assert.equal(store.getProjects()[0].tagCatalog, undefined)
  mutate(add)
  assert.throws(() => mutate(add), { status: 409 })
  assert.equal(store.getProjects()[0].tagCatalog.rev, 1)
})
