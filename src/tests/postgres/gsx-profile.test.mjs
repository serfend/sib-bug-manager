import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteAttachments } from '../../api/sqlite/sqlite-attachments.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function seed(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const expires = Date.now() + 120000
  const register = (login, options) => accounts.register({
    login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
  }, { digest: login, previous: '', expires })
  const actor = await register('admin', { first: true, project: 'A' })
  const write = async (input) => store.mutate({ actor, ...input }, 'admin')
  const project = await write({ kind: 'project', name: 'GSX', parentId: 1, workflow: 'kanban', defectProfile: 'gsx' })
  await accounts.createInvite('admin', { code: 'join', role: '测试工程师', project, expires })
  const member = await register('member', { code: 'join' })
  const fields = {
    title: '标题'.repeat(127), description: '描述', tester: member, owner: actor,
    priority: 4, severity: '建议', frequency: '大概率复现', category: '硬件问题',
    foundVersion: 'v1', department: '质量', affiliation: 'A', environment: 3,
  }
  const id = await write({ kind: 'create', project, fields })
  const other = await write({ kind: 'create', project: 1, fields: { title: '旧表单' } })
  return { accounts, write, actor, member, project, id, other, fields }
}

test('PostgreSQL enforces the stored GSX template on edits and sync, including tester-only changes', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    const { accounts, write, actor, member, project, id, other } = await seed(store)
    const edit = (rev, fields, extra = []) => write({ kind: 'edit', project: 1, targets: [{ id, rev }, ...extra], fields })
    const read = async () => (await store.snapshot(null, 'admin')).issues.find((issue) => issue.id === id)
    const sync = createWorkspaceSync(null)
    const start = await store.sync(sync, {}, 'member')
    assert.equal(start.projects.length, 1)
    assert.equal(start.projects[0].defectProfile, 'gsx')
    assert.equal(start.projects[0].workflow, 'kanban')
    assert.deepEqual(start.issues, [await read()])
    await assert.rejects(write({ kind: 'rename', project, name: '新名称', defectProfile: 'gsx' }), { status: 400 })
    await write({ kind: 'rename', project, name: '新名称' })
    await assert.rejects(edit(1, { tester: actor }, [{ id: other, rev: 1 }]), { status: 400 })
    await assert.rejects(edit(1, { state: 2, description: ' ' }), { status: 400 })
    await assert.rejects(edit(1, { defectProfile: null }), { status: 400 })
    await assert.rejects(edit(1, { category: '功能' }), { status: 400 })
    assert.deepEqual(await read(), start.issues[0])
    await edit(1, { tester: actor })
    await edit(2, { tester: member })
    await edit(3, { state: 6, priority: 0, environment: 2 })
    const delta = await store.sync(sync, { cursor: start.cursor }, 'member')
    const current = await read()
    assert.deepEqual(delta.issues, [current])
    assert.equal(delta.projects[0].defectProfile, 'gsx')
    assert.equal(current.defectProfile, 'gsx')
    assert.equal(current.tester, member)
    assert.match(current.history.at(-1).action, /挂起.*最高.*预生产环境/)
    await accounts.changeMember('admin', () => ({ id: member, role: '测试工程师', projects: [1] }))
    await edit(4, { department: '变更部门' })
    assert.equal((await read()).tester, member)
    await edit(5, { tester: actor })
    await assert.rejects(edit(6, { tester: member }), { status: 400 })
    await assert.rejects(edit(5, { department: '冲突' }), { status: 409 })
    assert.equal((await read()).department, '变更部门')
  } finally {
    await store.close()
  }
})

test('GSX migration checks profile and dictionary consistency without rewriting historical members or legacy rows', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'gsx.sqlite')
  const source = openStore(filename)
  let expected
  try {
    sqliteAttachments(source)
    const { accounts, member, id, actor } = await seed(source)
    const original = source.getIssue(id)
    for (const patch of [{ defectProfile: undefined }, { category: '功能' }, { tester: 0 }, { department: 'x\ny' }]) {
      source.saveIssue({ ...original, ...patch })
      await assert.rejects(migrateTeam({ filename, url, importing: true }), /缺陷字段与项目模板不一致/)
    }
    source.saveIssue(original)
    accounts.changeMember('admin', () => ({ id: member, role: '测试工程师', projects: [1] }))
    expected = source.snapshot(source.getMembers().find((m) => m.id === actor))
  } finally {
    source.close()
  }
  const counts = await migrateTeam({ filename, url, importing: true })
  assert.equal(counts.issues, 2)
  assert.deepEqual(await migrateTeam({ filename, url }), counts)
  const target = await openTeamPostgres(url)
  try {
    const login = await target.accounts.byLogin('admin')
    await target.accounts.login(login, { previous: '', digest: 'admin', expires: Date.now() + 120000 })
    assert.deepEqual(await target.snapshot(null, 'admin'), expected)
    const issue = expected.issues.find((item) => item.defectProfile === 'gsx')
    await target.mutate({ actor: login.member, kind: 'edit', targets: [{ id: issue.id, rev: issue.rev }],
      fields: { description: '保留原测试人员' } }, 'admin')
    const updated = (await target.snapshot(null, 'admin')).issues.find((item) => item.id === issue.id)
    assert.equal(updated.tester, issue.tester)
    assert.equal(updated.defectProfile, 'gsx')
    assert.equal(updated.workflow, 'kanban')
  } finally {
    await target.close()
  }
})
