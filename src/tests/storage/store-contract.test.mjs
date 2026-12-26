import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, hasAccess, openStore } from '../../api/store.mjs'
import { openSqliteRepository } from '../../api/sqlite/sqlite-repository.mjs'
import { fixtureStore } from '../fixtures/store.mjs'
import { roles } from '../../shared/workspace.mjs'

test('openStore exposes synchronous, destructurable account and attachment operations', (t) => {
  const { db, close, get, set, getMembers, getIssue, saveIssue, snapshot, mutate, transaction } =
    openStore(':memory:')
  t.after(close)
  assert.deepEqual(snapshot(), { actor: undefined, members: [], projects: [], seen: {}, issues: [] })
  const member = { id: 100001, name: '测试', role: roles[0], projects: [] }
  assert.equal(hasAccess(member, 1), true)
  assert.throws(() => check(false, '失败', 403), { status: 403, message: '失败' })
  const result = transaction(() => {
    set('members', [member])
    set('projects', [{ id: 1, name: '团队' }])
    set('cookieId', 'test-only')
    return member
  })
  assert.equal(result, member)
  assert.equal(get('cookieId'), 'test-only')
  assert.deepEqual(getMembers(), [member])
  assert.equal(getIssue(1), undefined)
  const id = mutate({ kind: 'create', actor: member.id, project: 1, fields: { title: '测试' } })
  assert.equal(id, 1)
  const original = getIssue(id)
  const event = { user: member.id, time: original.updated + 1, action: '附件记录' }
  db.exec('CREATE TEMP TABLE evidence (issue INTEGER PRIMARY KEY)')
  const record = () => {
    db.prepare('INSERT INTO evidence VALUES (?)').run(id)
    const issue = getIssue(id)
    issue.history.push(event)
    issue.updated = event.time
    saveIssue(issue)
  }
  const failure = new Error('写入中止')
  assert.throws(
    () => transaction(() => {
      record()
      set('members', [])
      throw failure
    }),
    (error) => error === failure,
  )
  assert.equal(db.prepare('SELECT count(*) AS n FROM evidence').get().n, 0)
  assert.deepEqual(getMembers(), [member])
  assert.deepEqual(getIssue(id), original)
  transaction(record)
  assert.equal(db.prepare('SELECT issue FROM evidence').get().issue, id)
  assert.deepEqual(snapshot(member).issues[0], {
    ...original,
    updated: event.time,
    history: [...original.history, event],
  })
})

test('SQLite keeps the most recent seen time per member even when writes arrive out of order', (t) => {
  const repo = openSqliteRepository(':memory:')
  t.after(repo.close)
  repo.setSeen(1, 200)
  repo.setSeen(2, 100)
  repo.setSeen(1, 150)
  repo.setSeen(2, 120)
  assert.equal(repo.getSeen(1), 200)
  assert.deepEqual(repo.listSeen(), { 1: 200, 2: 120 })
})

test('SQLite reads distinguish all projects, a project subset and an empty scope', (t) => {
  const source = fixtureStore(':memory:', 2)
  const repository = openSqliteRepository(':memory:')
  t.after(source.close)
  t.after(repository.close)
  const view = source.snapshot(source.getMembers()[1])
  const issues = view.projects.map((project) => view.issues.find((issue) => issue.project === project.id))
  repository.transaction(() => issues.forEach(repository.saveIssue))
  assert.deepEqual(repository.listIssues(), issues.toSorted((a, b) => b.id - a.id))
  assert.deepEqual(repository.listIssues([issues[1].project]), [issues[1]])
  assert.deepEqual(repository.listIssues([]), [])
})

test('SQLite write failure on the second issue rolls the batch back and releases the transaction', (t) => {
  const { db, close, getIssue, mutate } = fixtureStore()
  t.after(close)
  const create = (title) => mutate({ actor: 1, kind: 'create', project: 1, fields: { title } })
  const targets = [getIssue(create('甲')), getIssue(create('乙'))]
  const edit = () => mutate({ actor: 1, kind: 'edit', targets, fields: { priority: 0 } })
  db.exec(`
    CREATE TEMP TRIGGER reject_second BEFORE INSERT ON issues WHEN NEW.id = ${targets[1].id}
    BEGIN SELECT RAISE(ABORT, 'second issue failed'); END;
  `)
  assert.throws(edit, /second issue failed/)
  assert.deepEqual(targets.map(({ id }) => getIssue(id)), targets)
  db.exec('DROP TRIGGER reject_second')
  assert.equal(edit(), undefined)
  assert.deepEqual(targets.map(({ id }) => getIssue(id).rev), [2, 2])
})

test('a file-backed workspace reopens without reseeding, preserving issue order, seen and ids', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sib-store-contract-'))
  const filename = join(dir, 'test.sqlite')
  t.after(() => {
    unlinkSync(filename)
    rmdirSync(dir)
  })
  const first = fixtureStore(filename)
  let before
  try {
    const project = first.mutate({ actor: 1, kind: 'project', name: '本地测试' })
    first.mutate({ kind: 'create', actor: 1, project, fields: { title: '持久化', tags: [2, 0] } })
    first.mutate({ actor: 1, kind: 'seen' })
    before = first.snapshot()
  } finally {
    first.close()
  }
  const second = openStore(filename)
  try {
    assert.deepEqual(second.snapshot(), before)
    assert.equal(before.issues[0].title, '持久化')
    const id = second.mutate({ kind: 'create', actor: 1, project: 1, fields: { title: '继续' } })
    assert.equal(id, before.issues[0].id + 1)
  } finally {
    second.close()
  }
})
