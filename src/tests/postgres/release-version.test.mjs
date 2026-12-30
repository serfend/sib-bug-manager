import assert from 'node:assert/strict'
import test from 'node:test'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('PostgreSQL snapshots and scoped deltas preserve explicit plan versions and reject stale edits', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    const { accounts } = store
    const expires = Date.now() + 60000
    const register = (login, options) => accounts.register({
      login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
    }, { digest: login, previous: '', expires })
    const actor = await register('admin', { first: true, project: 'A' })
    await accounts.createInvite('admin', { code: 'join', role: '测试工程师', project: 1, expires })
    const member = await register('member', { code: 'join' })
    const other = await store.mutate({ actor, kind: 'project', name: 'B' }, 'admin')
    const details = {
      category: '发布测试', owner: actor, targetVersion: 0, state: '未开始',
      startDate: '', dueDate: '', actualEnd: '', summary: '',
    }
    const create = { kind: 'testPlan', actor, project: 1, action: 'create', name: '发布', details }
    const planId = await store.mutate(create, 'admin')
    await store.mutate({ ...create, project: other }, 'admin')
    const sync = createWorkspaceSync(null)
    const start = await store.sync(sync, {}, 'member')
    assert.equal(start.projects[0].testPlans[0].details.targetVersion, 0)
    const edit = { ...create, action: 'settings', actor: member, planId, rev: 1 }
    await assert.rejects(store.mutate({ ...edit, project: other }, 'member'), { status: 403 })
    await assert.rejects(store.mutate({ ...edit, details: { ...details, targetVersion: '1' } }, 'member'), { status: 400 })
    await store.mutate({ ...edit, details: { ...details, targetVersion: 1 } }, 'member')
    await assert.rejects(store.mutate(edit, 'member'), { status: 409 })
    const delta = await store.sync(sync, { cursor: start.cursor }, 'member')
    assert.equal(delta.type, 'delta')
    assert.equal(delta.projects.length, 1)
    assert.equal(delta.projects[0].testPlans[0].details.targetVersion, 1)
    await accounts.changeMember('admin', () => ({ id: member, role: '观察员', projects: [1] }))
    const clear = { ...edit, rev: 2, details: { ...details, targetVersion: null } }
    await assert.rejects(store.mutate(clear, 'member'), { status: 403 })
    await store.mutate({ ...clear, actor }, 'admin')
    const result = await store.snapshot(null, 'admin')
    assert.deepEqual(result.projects.map((p) => p.testPlans[0].details.targetVersion), [undefined, 0])
    const version = { kind: 'version', action: 'save', actor, project: 1, name: 'v3.0', rev: 0 }
    const id = await store.mutate(version, 'admin')
    await assert.rejects(store.mutate(version, 'admin'), { status: 409 })
    await store.mutate({ ...edit, actor, rev: 3, details: { ...details, targetVersion: id } }, 'admin')
    const issue = await store.mutate({ kind: 'create', actor, project: 1, fields: { title: '版本验证' } }, 'admin')
    await store.mutate({ kind: 'edit', actor, targets: [{ id: issue, rev: 1 }], fields: { version: id } }, 'admin')
    const updated = await store.snapshot(null, 'member')
    assert.equal(updated.projects[0].versionCatalog.items[id].name, 'v3.0')
    assert.equal(updated.projects[0].testPlans[0].details.targetVersion, id)
    assert.equal(updated.issues[0].version, id)
  } finally {
    await store.close()
  }
})
