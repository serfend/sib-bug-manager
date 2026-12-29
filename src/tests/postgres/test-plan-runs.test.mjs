import test from 'node:test'
import assert from 'node:assert/strict'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('PostgreSQL resolves a different assignee, syncs runs and rechecks access on save', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    const { accounts } = store
    const expires = Date.now() + 60000
    const register = (login, options) => accounts.register({
      login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
    }, { digest: login, previous: '', expires })
    const admin = await register('admin', { first: true, project: 'A' })
    await accounts.createInvite('admin', { code: 'join', role: '测试工程师', project: 1, expires })
    const member = await register('member', { code: 'join' })
    const base = { kind: 'testPlan', project: 1, actor: admin }
    const planId = await store.mutate({ ...base, action: 'create', name: '复测' }, 'admin')
    const fields = { code: 'T1', title: '指派', module: '', assignee: member, priority: 0 }
    const save = { ...base, planId, action: 'saveCase', fields }
    const sync = createWorkspaceSync(null)
    const { cursor } = await store.sync(sync, {}, 'member')
    await store.mutate({ ...save, rev: 1 }, 'admin')
    const execute = { ...base, planId, caseId: 1, action: 'execute', actor: member, rev: 2, result: 4, note: '失败' }
    await store.mutate(execute, 'member')
    await assert.rejects(store.mutate(execute, 'member'), { status: 409 })
    await store.mutate({ ...execute, actor: admin, rev: 3, result: 0, note: '重置' }, 'admin')
    const delta = await store.sync(sync, { cursor }, 'member')
    assert.equal(delta.type, 'delta')
    const plan = delta.projects[0].testPlans[0]
    const [failure, reset] = plan.cases[0].history
    assert.ok(failure.executed && reset.executed)
    assert.deepEqual(plan.cases[0], { ...fields, id: 1, result: 0, history: [
      { result: 4, executor: member, executed: failure.executed, note: '失败' },
      { result: 0, executor: admin, executed: reset.executed, note: '重置' },
    ] })
    await store.mutate({ ...save, rev: 4, fields: { ...fields, code: 'T2', assignee: admin } }, 'admin')
    const bulk = { ...base, planId, action: 'bulk', rev: 5, caseIds: [1, 2],
      patch: { assignee: member, result: 1, priority: 2, note: '集体验证' } }
    await store.mutate(bulk, 'admin')
    const after = (await store.snapshot(null, 'admin')).projects[0].testPlans[0]
    assert.equal(after.rev, 6)
    assert.equal(after.cases.length, 2)
    for (const item of after.cases) {
      assert.equal(item.assignee, member)
      assert.equal(item.priority, 2)
      assert.equal(item.history.at(-1).executor, admin)
      assert.equal(item.history.at(-1).note, '集体验证')
    }
    await accounts.changeMember('admin', () => ({ id: member, role: '观察员', projects: [1] }))
    await assert.rejects(store.mutate({ ...bulk, rev: 6 }, 'admin'), { status: 400 })
    await assert.rejects(store.mutate({ ...save, caseId: 1, rev: 6 }, 'admin'), { status: 400 })
    await assert.rejects(store.mutate({ ...execute, rev: 6 }, 'member'), { status: 403 })
    assert.deepEqual((await store.snapshot(null, 'admin')).projects[0].testPlans, [after])
  } finally {
    await store.close()
  }
})
