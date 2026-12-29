import assert from 'node:assert/strict'
import test from 'node:test'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('PostgreSQL persists scoped test links, rolls back invalid batches and serializes competing edits', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    const { accounts } = store
    const expires = Date.now() + 120000
    const register = (login, options) => accounts.register({
      login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
    }, { digest: login, previous: '', expires })
    const admin = await register('admin', { first: true, project: 'A' })
    await accounts.createInvite('admin', { code: 'join', role: '测试工程师', project: 1, expires })
    const member = await register('member', { code: 'join' })
    const write = (input) => store.mutate({ project: 1, actor: admin, ...input }, 'admin')
    const otherProject = await write({ kind: 'project', name: 'B' })
    const planId = await write({ kind: 'testPlan', action: 'create', name: '登录' })
    await write({ kind: 'testPlan', action: 'saveCase', planId, rev: 1,
      fields: { code: 'TC-1', title: '登录', module: '' } })
    const item = { planId, caseId: 1 }
    const failure = { ...item, run: 1 }
    const passed = { ...item, run: 3 }
    for (const [i, result] of [4, 0, 1].entries()) {
      await write({ kind: 'testPlan', action: 'execute', ...item, rev: 2 + i, result, note: '不写进缺陷活动' })
    }
    const id = await write({ kind: 'create', fields: { title: '登录失败', testLink: item } })
    const other = await write({ kind: 'create', project: otherProject, fields: { title: '成员不可见' } })
    const read = async () => (await store.snapshot(null, 'member')).issues.find((issue) => issue.id === id)
    const edit = (rev, fields, extra = []) => ({
      kind: 'edit', project: otherProject, targets: [{ id, rev }, ...extra], fields,
    })
    const fromMember = (input) => store.mutate({ ...input, actor: member }, 'member')
    const links = [failure, passed, { planId }]
    const fields = { testLinks: links, state: 1 }
    const before = await read()
    const batch = edit(1, fields, [{ id: other, rev: 1 }])
    await assert.rejects(fromMember(batch), { status: 404 })
    await assert.rejects(write(batch), { status: 400 })
    await assert.rejects(write(edit(1, { testLinks: [failure, { ...item, run: 2 }] })), { status: 400 })
    await assert.rejects(write(edit(1, { testLink: null, testLinks: [] })), { status: 400 })
    assert.deepEqual(await read(), before)
    const sync = createWorkspaceSync(null)
    const { cursor } = await store.sync(sync, {}, 'member')
    await fromMember(edit(1, fields))
    const delta = await store.sync(sync, { cursor }, 'member')
    assert.equal(delta.type, 'delta')
    const linked = await read()
    assert.deepEqual(delta.issues, [linked])
    assert.deepEqual(linked.testLinks, links)
    assert.deepEqual(linked.testLink, failure)
    assert.equal(linked.owner, member)
    assert.equal(linked.history.length, 2)
    assert.doesNotMatch(linked.history.at(-1).action, /不写进缺陷活动/)
    await write(edit(2, { testLinks: links }))
    assert.deepEqual(await read(), linked)
    const contenders = [
      write(edit(2, { testLink: null })),
      fromMember(edit(2, { testLinks: [failure, passed] })),
    ]
    const results = await Promise.allSettled(contenders)
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
    assert.equal(results.find((result) => result.status === 'rejected').reason.status, 409)
    const winner = await read()
    const expected = results[0].status === 'fulfilled' ? links.slice(1) : links.slice(0, 2)
    assert.deepEqual(winner.testLinks, expected)
    assert.deepEqual(winner.testLink, expected[0])
    assert.equal(winner.rev, 3)
    assert.equal(winner.history.length, 3)
    await write(edit(3, { testLink: null }))
    const single = await read()
    assert.deepEqual(single.testLink, expected[1])
    assert.ok(!('testLinks' in single))
    await fromMember(edit(4, { testLinks: null }))
    const cleared = await read()
    assert.ok(!('testLink' in cleared) && !('testLinks' in cleared))
    assert.equal(cleared.history.length, 5)
  } finally {
    await store.close()
  }
})
