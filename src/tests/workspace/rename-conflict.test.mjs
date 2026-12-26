import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixtureStore } from '../fixtures/store.mjs'

function fixture(t) {
  const store = fixtureStore()
  t.after(store.close)
  store.set('projects', [{ id: 1, name: '客户端' }, { id: 2, name: '数据中心' }])
  return store
}

test('a stale project rename conflicts before duplicate validation and can retry against the latest name', (t) => {
  const { getProjects, mutate } = fixture(t)
  const draft = { kind: 'rename', actor: 1, project: 1, baseName: '客户端', name: ' 桌面端 ' }
  mutate({ ...draft, name: '移动端' })
  for (const name of [draft.name, '移动端', '数据中心']) {
    assert.throws(() => mutate({ ...draft, name }), { status: 409, message: /移动端/ })
  }
  assert.deepEqual(getProjects().map((p) => p.name), ['移动端', '数据中心'])
  const retry = { ...draft, baseName: '移动端' }
  assert.throws(() => mutate({ ...retry, name: '数据中心' }), { status: 400 })
  mutate(retry)
  assert.deepEqual(getProjects().map((p) => p.name), ['桌面端', '数据中心'])
})

test('only renames with an explicit baseline require a valid matching name', (t) => {
  const { getProjects, mutate } = fixture(t)
  const rename = { kind: 'rename', actor: 1, project: 1, name: '桌面端' }
  for (const baseName of [null, 1, ' ', 'a'.repeat(19)]) {
    assert.throws(() => mutate({ ...rename, baseName }), { status: 400 })
  }
  assert.throws(() => mutate({ ...rename, actor: 2, baseName: '旧名称' }), { status: 403 })
  assert.throws(() => mutate({ ...rename, project: 2, baseName: '客户端' }), { status: 409 })
  assert.equal(mutate(rename), 2)
  assert.equal(mutate({ ...rename, kind: 'project', baseName: '客户端', name: '新项目' }), 3)
  assert.deepEqual(getProjects().map((p) => p.name), ['桌面端', '数据中心', '新项目'])
})
