import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteAttachments } from '../../api/sqlite/sqlite-attachments.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { openPostgres } from '../../api/postgres/connection.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'
import { archiveInput } from '../fixtures/verification-plan.mjs'

// Independent v1 fixture in persisted index order (not the template's display order).
const legacy = {
  labels: ['待处理', '处理中', '待验证', '已关闭', '挂起'],
  paths: [[], [1], [1, 2], [1, 2, 3], [4]],
  next: [[1, 4], [0, 2, 4], [1, 3, 4], [0], [0, 1]],
}
const kanban = {
  labels: ['新提交', '处理中', '已修复', '已发布', '重新打开', '已拒绝', '挂起'],
  paths: [[], [1], [2], [2, 3], [2, 4], [5], [6]],
  next: [[1, 2, 5, 6], [2, 6], [1, 3, 4], [4], [1, 2], [4], [1, 2, 3, 4, 5]],
}
const eight = {
  labels: ['新提交', '处理中', '已修复', '关闭', '重新打开', '已发布', '已拒绝', '挂起'],
  paths: [[], [1], [2], [3], [2, 4], [2, 5], [6], [7]],
  next: [[1, 2, 3, 6, 7], [2, 3, 7], [1, 3, 4, 5], [0, 1, 2, 4, 5, 6, 7],
    [1, 2, 3], [3, 4], [3, 4], [1, 2, 3, 4, 5, 6]],
}

async function team(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const expires = Date.now() + 600000
  const register = (login, options) => accounts.register({
    login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
  }, { digest: login, previous: '', expires })
  const actor = await register('admin', { first: true, project: '旧项目' })
  await accounts.createInvite('admin', { code: 'join', role: '开发工程师', project: null, expires })
  const owner = await register('member', { code: 'join' })
  const admin = await accounts.current('admin')
  const change = async (input, events) => store.mutate({ actor, ...input }, 'admin', events)
  return { owner, change, snapshot: () => store.snapshot(admin, 'admin') }
}

async function exercise(store) {
  const { owner, change, snapshot } = await team(store)
  for (const [key, matrix] of Object.entries({ legacy, kanban, scrum: eight, waterfall: eight, hybrid: eight })) {
    const workflow = key === 'legacy' ? undefined : key
    const project = workflow ? await change({ kind: 'project', name: key, workflow, parentId: 1 }) : 1
    const { paths, next, labels } = matrix
    for (const [from, path] of paths.entries()) {
      const ids = []
      for (const to of labels.keys()) {
        ids.push(await change({ kind: 'create', project, fields: { title: key + from + ':' + to, owner } }))
      }
      let rev = 1
      for (const state of path) {
        if (state === 3) {
          for (const id of ids) await change(archiveInput(id, rev))
          rev++
        }
        await change({ kind: 'edit', targets: ids.map((id) => ({ id, rev })), fields: { state } })
        rev++
      }
      for (const [to, id] of ids.entries()) {
        const events = []
        const target = { id, rev }
        const move = () => change({ kind: 'edit', project: 1, targets: [target], fields: { state: to } }, events)
        if (to === 3 && next[from].includes(to)) {
          await assert.rejects(move(), { status: 400, message: /提交验证方案/ })
          await change(archiveInput(id, rev))
          target.rev++
        }
        if (from === to || next[from].includes(to)) await move()
        else await assert.rejects(move(), { status: 403 }, key + ':' + from + '->' + to)
        if (next[from].includes(to)) {
          assert.equal(events.length, 1)
          assert.equal(events[0].workflow, workflow)
          assert.deepEqual([events[0].fromState, events[0].toState], [from, to])
        } else assert.deepEqual(events, [])
      }
      const view = await snapshot()
      assert.equal(view.projects.find((p) => p.id === project).workflow, workflow)
      const issues = new Map(view.issues.map((issue) => [issue.id, issue]))
      for (const [to, id] of ids.entries()) {
        const issue = issues.get(id)
        const changed = next[from].includes(to)
        assert.equal(issue.workflow, workflow)
        assert.equal(issue.state, changed ? to : from)
        assert.equal(issue.rev, rev + Number(changed) + Number(changed && to === 3))
        assert.equal(issue.history.length, issue.rev)
        assert.equal(issue.owner, owner)
        if (!changed) continue
        const event = issue.history.at(-1)
        assert.deepEqual([event.fromState, event.toState], [from, to])
        if (workflow) assert.equal(event.action, '将状态修改为 ' + labels[to])
      }
    }
  }
  return snapshot()
}

test('SQLite validates all v1 state pairs including legacy and unchanged diagonals', async (t) => {
  const store = openStore(':memory:')
  t.after(store.close)
  await exercise(store)
})

test('concurrent PostgreSQL reminder workers append each due reminder only once', isolated, async t => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    const { change, snapshot, owner } = await team(store)
    const id = await change({ kind: 'create', project: 1, fields: { title: '等待复测', owner } })
    await change({ kind: 'edit', fields: { state: 4 }, targets: [{ id, rev: 1 }] })
    const issue = (await snapshot()).issues[0]
    const run = () => store.wakeSuspensions(issue.suspension.next)
    assert.deepEqual((await Promise.all([run(), run()])).flat(), [id])
    const after = (await snapshot()).issues[0]
    assert.deepEqual(after.suspension.sent, [7])
    assert.deepEqual(after.history.at(-1).wake, { day: 7, recipients: [owner] })
    assert.deepEqual(after.suspension.pending, [15, 31])
    assert.deepEqual(await run(), [])
  } finally { await store.close() }
})

test('PostgreSQL and SQLite agree for every v1 state pair, activity, revision and assignee', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const pg = await openTeamPostgres(url)
  const sqlite = openStore(':memory:')
  const time = Date.now()
  const now = t.mock.method(Date, 'now', () => time)
  try {
    assert.deepEqual(await exercise(pg), await exercise(sqlite))
  } finally {
    now.mock.restore()
    sqlite.close()
    await pg.close()
  }
})

test('upgrading a pre-workflow PostgreSQL schema keeps existing project and issue snapshots unchanged', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  let before
  try {
    const { change, snapshot } = await team(store)
    await change({ kind: 'create', project: 1, fields: { title: '存量缺陷' } })
    before = await snapshot()
  } finally {
    await store.close()
  }
  // Restore the v8 schema on this disposable cluster, with existing rows and sessions.
  const db = await openPostgres(url)
  try {
    await db.write(async (tx) => {
      await tx.query('ALTER TABLE projects DROP COLUMN workflow, DROP COLUMN "defectProfile", DROP COLUMN baselines')
      await tx.query('ALTER TABLE projects DROP COLUMN "libraryPolicy"')
      await tx.query('ALTER TABLE projects DROP COLUMN "tagCatalog", DROP COLUMN "productModels"')
      await tx.query('ALTER TABLE projects DROP COLUMN "productModelProfiles", DROP COLUMN "versionCatalog"')
      await tx.query('DROP TABLE fault_catalog')
      await tx.query('DROP TABLE role_catalog')
      await tx.query('ALTER TABLE members DROP COLUMN "readOnly"')
      await tx.query('ALTER TABLE members DROP COLUMN "issueRules", DROP COLUMN avatar')
      await tx.query('ALTER TABLE invites DROP COLUMN invitee, DROP COLUMN login')
      await tx.query('DROP TABLE step_evidence,shared_views,mail_preferences,team_tools,system_logs,login_history')
      await tx.query('ALTER TABLE settings DROP COLUMN mail')
      await tx.query('ALTER TABLE accounts DROP COLUMN disabled, DROP COLUMN profile, DROP COLUMN avatar_png')
      await tx.query('ALTER TABLE sessions DROP COLUMN sid, DROP COLUMN started, DROP COLUMN seen, DROP COLUMN ip, DROP COLUMN device')
      await tx.query('DELETE FROM migrations WHERE version > 8')
    })
  } finally {
    await db.close()
  }
  const upgraded = await openTeamPostgres(url)
  try {
    assert.deepEqual(await upgraded.snapshot(null, 'admin'), before)
    const actor = before.actor
    await assert.rejects(upgraded.mutate({ kind: 'rename', actor, project: 1, name: '修改', workflow: 'kanban' },
      'admin'), { status: 400 })
    const project = await upgraded.mutate({ kind: 'project', actor, name: '新增', workflow: 'hybrid' }, 'admin')
    await upgraded.mutate({ kind: 'rename', actor, project, name: '改名' }, 'admin')
    await upgraded.mutate({ kind: 'create', actor, project, fields: { title: '新增缺陷' } }, 'admin')
    const after = await upgraded.snapshot(null, 'admin')
    assert.deepEqual(after.projects[0], before.projects[0])
    assert.deepEqual(after.issues[1], before.issues[0])
    assert.equal(after.projects[1].workflow, 'hybrid')
    assert.equal(after.issues[0].workflow, 'hybrid')
  } finally {
    await upgraded.close()
  }
})

test('team migration preserves workflow keys, rejects mismatches and rechecks owners after completion', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'workflow.sqlite')
  const source = openStore(filename)
  let expected, owner, scrum, kanbanId
  try {
    sqliteAttachments(source)
    const teamData = await team(source)
    const { change, snapshot } = teamData
    owner = teamData.owner
    scrum = await change({ kind: 'project', workflow: 'scrum', name: '迭代' })
    kanbanId = await change({ kind: 'project', workflow: 'kanban', name: '看板' })
    await change({ kind: 'addProductModel', project: scrum, name: 'MX-21', profile: {
      rev: 0, alias: '工业网关', icon: 'radio', tags: ['试产'], description: '双频', enabled: true, hidden: true,
    } })
    await change({ kind: 'create', project: 1, fields: { title: '旧记录' } })
    for (const project of [scrum, kanbanId]) {
      const id = await change({ kind: 'create', project, fields: { title: '待重开', owner } })
      await change({ kind: 'edit', targets: [{ id, rev: 1 }], fields: { state: 2 } })
      await change(archiveInput(id, 2))
      await change({ kind: 'edit', targets: [{ id, rev: 3 }], fields: { state: 3 } })
    }
    expected = await snapshot()
    const issue = source.getIssue(2)
    source.saveIssue({ ...issue, workflow: 'kanban' })
    await assert.rejects(migrateTeam({ filename, url, importing: true }), /工作流与项目不一致/)
    source.saveIssue(issue)
  } finally {
    source.close()
  }
  const counts = await migrateTeam({ filename, url, importing: true })
  assert.deepEqual(await migrateTeam({ filename, url }), counts)
  const target = await openTeamPostgres(url)
  try {
    const login = await target.accounts.byLogin('admin')
    await target.accounts.login(login, { previous: '', digest: 'admin', expires: Date.now() + 120000 })
    const snapshot = () => target.snapshot(null, 'admin')
    assert.deepEqual(await snapshot(), expected)
    await target.accounts.changeMember('admin', () => ({ id: owner, role: '开发工程师', projects: [kanbanId] }))
    const edit = (targets, fields) => target.mutate({ actor: login.member, kind: 'edit', targets, fields }, 'admin')
    await assert.rejects(edit([{ id: 2, rev: 4 }, { id: 3, rev: 3 }], { state: 4 }), { status: 409 })
    assert.deepEqual((await snapshot()).issues, expected.issues)
    await edit([{ id: 2, rev: 4 }, { id: 3, rev: 4 }], { state: 4 })
    const view = await snapshot()
    const reopened = view.issues.find((issue) => issue.project === scrum)
    assert.equal(reopened.owner, 0)
    assert.equal(view.issues.find((issue) => issue.project === kanbanId).owner, owner)
    assert.match(reopened.history.at(-1).action, /重新打开.*未分配/)
    await edit([{ id: 2, rev: 5 }], { state: 1 })
    assert.equal((await snapshot()).issues.find((issue) => issue.id === 2).owner, login.member)
  } finally {
    await target.close()
  }
})
