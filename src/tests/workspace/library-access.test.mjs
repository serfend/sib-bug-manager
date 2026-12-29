import test from 'node:test'
import assert from 'node:assert/strict'
import { fixtureStore } from '../fixtures/store.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { librarySearchQuery } from '../../api/workspace/test-library.mjs'

test('library grants and withdrawals replace scoped sync metadata without exporting policies or projects', async (t) => {
  const store = fixtureStore()
  t.after(() => store.close())
  const members = store.getMembers()
  const user = members[1]
  user.projects = [1]
  store.set('members', members)
  store.set('projects', [{ id: 1, name: '日常' }, { id: 2, name: '不可见项目名' }])
  store.mutate({ actor: 1, project: 2, kind: 'create', fields: { title: '不可见缺陷' } })
  for (const project of [1, 2]) store.mutate({ kind: 'testLibrary', action: 'save', actor: 1, project, fields: {
    code: 'X', module: '私有模块', title: '待规划用例', maintainer: 1, automated: false, notes: '',
    importance: 1, caseType: '功能测试', precondition: '', steps: [{ description: '第一步', expected: '成功' }],
  } })
  const sync = createWorkspaceSync(sqliteSyncSource(store))
  const set = (project, member, access, rev) => {
    const input = { kind: 'testLibrary', action: 'access', actor: 1, project, member, access, rev }
    sync.record(committedChange(input, store.mutate(input)))
  }
  const initial = await sync.read(user)
  assert.deepEqual(initial.projects, [{ id: 1, name: '日常', libraryRev: 1 }])
  set(1, user.id, 'none', 0)
  set(2, user.id, 'read', 0)
  set(1, members[2].id, 'read', 1)
  const shared = await sync.read(user, { cursor: initial.cursor })
  assert.equal(shared.type, 'delta')
  assert.deepEqual(shared.projects, [{ id: 1, name: '日常', libraryAccess: 'none' }])
  assert.deepEqual(shared.members.flatMap((m) => m.libraryShares ?? []), [{ id: 2, access: 'read', libraryRev: 1 }])
  assert.equal(shared.members.find((m) => m.id === user.id).libraryShares.length, 1)
  assert.doesNotMatch(JSON.stringify(shared), /不可见|待规划|私有模块|libraryPolicy|grants/)
  const admin = await sync.read(members[0])
  assert.deepEqual(admin.projects[0].libraryPolicy, { rev: 2, grants: { 2: 'none', 3: 'read' } })
  set(2, user.id, 'none', 1)
  const revoked = await sync.read(user, { cursor: shared.cursor })
  assert.doesNotMatch(JSON.stringify(revoked), /不可见|待规划|私有模块|libraryRev|libraryShares|libraryPolicy/)
  assert.deepEqual(store.librarySearch(user, librarySearchQuery({ q: 'X' })), { items: [], more: false })
})

test('library search parses bounded single-valued parameters and does not take a scope from the client', () => {
  for (const query of [{ q: ['1'] }, { page: '-1' }, { current: '0' }, { current: ['1'] }, { q: 'A'.repeat(161) }]) {
    assert.throws(() => librarySearchQuery({ q: 'X', ...query }), { status: 400 })
  }
  assert.deepEqual(librarySearchQuery({ q: ' X ', project: '2', actor: '1', size: '500' }), { q: 'X', page: 1 })
})
