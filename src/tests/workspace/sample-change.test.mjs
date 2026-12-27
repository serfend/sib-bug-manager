import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { sampleChangeValues, sampleContentLimit } from '../../shared/sample-change.mjs'

function fixture(t) {
  const store = fixtureStore()
  t.after(store.close)
  const sync = createWorkspaceSync(sqliteSyncSource(store))
  function write(input) {
    const result = store.mutate(input)
    sync.record(committedChange(input, result))
    return result
  }
  const create = (fields = {}) => write({ actor: 1, project: 1, kind: 'create', fields: { title: '示例', ...fields } })
  const edit = (target, fields) => write({ actor: 2, kind: 'edit', targets: [target], fields })
  return { store, sync, create, edit, get: store.getIssue }
}

test('sample changes: legacy rows stay absent and verification is independent of the change flag', (t) => {
  const { create, edit, get } = fixture(t)
  const original = get(create())
  assert.equal(Object.hasOwn(original, 'sampleChange'), false)
  assert.deepEqual(sampleChangeValues(original.sampleChange), { changed: '未注明', content: '', verification: '未注明' })
  edit(original, { sampleChange: {} })
  assert.deepEqual(get(original.id), original)
  for (const [verification, label] of [['inVivo', '体内'], ['inVitro', '体外'], ['both', '体内和体外']]) {
    const recorded = get(create({ sampleChange: { verification } }))
    assert.deepEqual(recorded.sampleChange, { verification })
    assert.deepEqual(sampleChangeValues(recorded.sampleChange), { changed: '未注明', content: '', verification: label })
    assert.ok(recorded.history[0].action.includes('验证类型：' + label))
  }
  const unchanged = get(create({ sampleChange: { changed: false } }))
  assert.deepEqual(unchanged.sampleChange, { changed: false })
  assert.equal(sampleChangeValues(unchanged.sampleChange).changed, '否')
})

test('sample changes: malformed combinations on create and edit fail before any partial save', (t) => {
  const { create, edit, get, store } = fixture(t)
  const content = '甲'.repeat(sampleContentLimit)
  const issue = get(create({ sampleChange: { changed: true, content } }))
  assert.equal(issue.sampleChange.content, content)
  for (const sampleChange of [
    null, 0, '', [], true, { unknown: 1 }, { changed: 'false' }, { changed: null },
    { changed: true }, { changed: true, content: 3 }, { changed: true, content: ' \n\t' },
    { changed: true, content: content + '乙' }, { content: '旧内容' }, { changed: false, content: '旧内容' },
    { verification: 'toString' }, { verification: ['both'] }, { verification: 3 }, { verification: null },
  ]) {
    assert.throws(() => create({ sampleChange }), { status: 400 })
    assert.throws(() => edit(issue, { title: '不应写入', sampleChange }), { status: 400 })
  }
  assert.deepEqual(store.snapshot().issues, [issue])
})

test('sample changes: audit content edits without duplicating text or treating key order as an edit', (t) => {
  const { create, edit, get } = fixture(t)
  const sampleChange = { changed: true, content: '第一版', verification: 'both' }
  const first = get(create({ sampleChange }))
  assert.match(first.history[0].action, /创建了缺陷.*样品是否变更：是.*变更内容.*验证类型：体内和体外/)
  edit(first, { sampleChange: { verification: 'both', content: '第一版', changed: true } })
  assert.deepEqual(get(first.id), first)
  edit(first, { sampleChange: { ...sampleChange, content: '第二版' } })
  const second = get(first.id)
  assert.equal(second.rev, 2)
  assert.equal(second.history.at(-1).user, 2)
  assert.equal(second.history.at(-1).action, '修改了变更内容')
  assert.throws(() => edit(first, { sampleChange: { changed: false } }), { status: 409 })
  assert.deepEqual(get(first.id), second)
  edit(second, { sampleChange: { changed: false, verification: 'both' } })
  const last = get(first.id)
  assert.deepEqual(last.sampleChange, { changed: false, verification: 'both' })
  assert.match(last.history.at(-1).action, /样品是否变更：否.*清空了变更内容/)
  assert.doesNotMatch(JSON.stringify(last), /第一版|第二版/)
})

test('sample changes: extra, snapshots and incremental sync preserve replacements and explicit clearing', async (t) => {
  const { store, sync, create, edit, get } = fixture(t)
  const id = create()
  store.saveIssue({ ...get(id), extension: { source: 'legacy' } })
  const extra = () => JSON.parse(store.db.prepare('SELECT extra FROM issues WHERE id=?').get(id).extra)
  const before = await sync.read()
  const sampleChange = { changed: true, content: '="编号",\n第二行', verification: 'inVitro' }
  edit(get(id), { sampleChange })
  const added = await sync.read(undefined, before)
  assert.equal(added.type, 'delta')
  assert.deepEqual(added.issues[0].sampleChange, sampleChange)
  assert.deepEqual(extra(), { extension: { source: 'legacy' }, sampleChange })
  edit(get(id), { title: '仅改标题' })
  assert.deepEqual(store.snapshot().issues[0].sampleChange, sampleChange)
  edit(get(id), { sampleChange: {} })
  const cleared = await sync.read(undefined, added)
  assert.equal(cleared.type, 'delta')
  assert.equal(Object.hasOwn(cleared.issues[0], 'sampleChange'), false)
  assert.match(cleared.issues[0].history.at(-1).action, /样品是否变更：未注明.*清空了变更内容.*验证类型：未注明/)
  assert.deepEqual(extra(), { extension: { source: 'legacy' } })
})
