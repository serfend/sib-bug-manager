import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteAttachments } from '../../api/sqlite/sqlite-attachments.mjs'
import { openPostgres } from '../../api/postgres/connection.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function setup(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const expires = Date.now() + 120000
  const register = (login, options) => accounts.register({
    login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
  }, { digest: login, previous: '', expires })
  const admin = await register('admin', { first: true, project: 'A' })
  await accounts.createInvite('admin', { code: 'join', project: 1, role: '测试工程师', expires })
  const reviewer = await register('reviewer', { code: 'join' })
  const write = async (change) => store.mutate({ actor: admin, project: 1, kind: 'baseline', ...change }, 'admin')
  const review = async (change) => store.mutate({ actor: reviewer, project: 1, kind: 'baseline', ...change }, 'reviewer')
  const fields = { code: 'A1', title: '原版', module: '审批', caseType: '功能测试', importance: 1,
    automated: false, precondition: '', notes: '用例说明', maintainer: reviewer,
    steps: [{ description: '发起', expected: '已提交' }] }
  const sourceId = await write({ kind: 'testLibrary', action: 'save', fields })
  const planId = await write({ kind: 'testPlan', action: 'create', name: '计划' })
  const plan = { kind: 'testLibrary', action: 'plan', planId, rev: 1, items: [{ id: sourceId, version: 1 }] }
  await write(plan)
  const freeze = { action: 'freeze', planId, rev: 2, name: '里程碑', description: '内部说明', reviewer }
  const decide = { action: 'decide', baselineId: 1, rev: 1, sourceId, result: '通过', comment: '内部意见' }
  const complete = { action: 'complete', baselineId: 1, rev: 2 }
  const generate = { action: 'plan', baselineId: 1, rev: 3, name: '回归' }
  return { accounts, admin, reviewer, fields, write, review, plan, freeze, decide, complete, generate }
}

test('PostgreSQL serializes reviews, rolls back a late journal failure and syncs only authorized metadata', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  const db = await openPostgres(url, { migrate: false })
  try {
    const { accounts, reviewer, write, review, freeze, decide, complete, generate } = await setup(store)
    const other = await write({ kind: 'project', name: 'B' })
    const sync = createWorkspaceSync(null)
    const start = await store.sync(sync, {}, 'reviewer')
    const before = await store.eventTransport.version()
    await db.write((tx) => tx.query(`ALTER TABLE workspace_changes ADD CONSTRAINT reject_directory
      CHECK (NOT (change ? 'directory')) NOT VALID`))
    await assert.rejects(write(freeze), /23514/)
    assert.equal(await store.eventTransport.version(), before)
    assert.deepEqual((await store.snapshot(null, 'reviewer')).projects, start.projects)
    await db.write((tx) => tx.query('ALTER TABLE workspace_changes DROP CONSTRAINT reject_directory'))
    assert.equal(await write(freeze), 1)
    const first = await store.sync(sync, { cursor: start.cursor }, 'reviewer')
    assert.equal(first.type, 'delta')
    assert.equal(first.projects.length, 1)
    assert.equal(first.projects[0].baselines[0].reviewer, reviewer)
    const access = (project) => accounts.changeMember('admin', () =>
      ({ id: reviewer, role: '测试工程师', projects: [project] }))
    await access(other)
    await assert.rejects(review(decide), { status: 403 })
    const hidden = await store.sync(sync, { cursor: first.cursor }, 'reviewer')
    assert.equal(hidden.type, 'reset')
    assert.deepEqual(hidden.projects, [{ id: other, name: 'B' }])
    await access(1)
    await assert.rejects(write(decide), { status: 403 })
    const version = await store.eventTransport.version()
    const results = await Promise.allSettled([review(decide), review(decide)])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409)
    assert.equal(await store.eventTransport.version(), version + 1)
    const journal = await db.read((tx) => tx.one('SELECT change FROM workspace_changes ORDER BY revision DESC LIMIT 1'))
    assert.deepEqual(journal.change, { directory: true })
    await assert.rejects(write(complete), { status: 403 })
    await review(complete)
    assert.equal(await write(generate), 2)
    const current = (await store.snapshot(null, 'admin')).projects[0]
    const [baseline] = current.baselines
    assert.equal(baseline.rev, 3)
    assert.equal(baseline.decisions.length, 1)
    assert.equal(baseline.decisions[0].user, reviewer)
    assert.deepEqual(current.testPlans[1].cases[0].source, baseline.items[0])
    assert.equal(current.testPlans[1].cases[0].result, 0)
  } finally {
    await db.close()
    await store.close()
  }
})

test('offline migration verifies frozen library versions and review integrity, then allows planning after import', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'baseline.sqlite')
  const source = openStore(filename)
  let expected, generate
  try {
    sqliteAttachments(source)
    const seed = await setup(source)
    const { write, review, plan, fields, freeze, decide, complete } = seed
    generate = seed.generate
    await write(freeze)
    await review(decide)
    await review(complete)
    await write({ kind: 'testLibrary', action: 'save', id: 1, version: 1, fields: { ...fields, title: '新版' } })
    await write({ ...plan, rev: 2, items: [{ id: 1, version: 2 }] })
    expected = source.getProjects()
    const baseline = expected[0].baselines[0]
    assert.equal(baseline.items[0].version, 1)
    assert.equal(expected[0].testPlans[0].cases[0].source.version, 2)
    for (const patch of [
      { items: [{ ...baseline.items[0], title: '篡改' }] },
      { decisions: [{ ...baseline.decisions[0], user: seed.admin }] },
      { decisions: [], rev: 2 }, { rev: 9 },
    ]) {
      source.set('projects', [{ ...expected[0], baselines: [{ ...baseline, ...patch }] }])
      await assert.rejects(migrateTeam({ filename, url, importing: true }), /测试基线/)
    }
    source.set('projects', expected)
  } finally {
    source.close()
  }
  const counts = await migrateTeam({ filename, url, importing: true })
  assert.deepEqual(await migrateTeam({ filename, url }), counts)
  const target = await openTeamPostgres(url)
  try {
    const login = await target.accounts.byLogin('admin')
    await target.accounts.login(login, { previous: '', digest: 'new', expires: Date.now() + 60000 })
    const snapshot = () => target.snapshot(null, 'new')
    assert.deepEqual((await snapshot()).projects, expected)
    await target.mutate({ actor: login.member, project: 1, kind: 'baseline', ...generate }, 'new')
    const project = (await snapshot()).projects[0]
    assert.equal(project.testPlans[1].cases[0].source.title, '原版')
    assert.deepEqual(project.baselines, expected[0].baselines)
  } finally {
    await target.close()
  }
})
