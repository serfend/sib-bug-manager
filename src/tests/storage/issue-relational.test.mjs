import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Worker } from 'node:worker_threads'
import { openStore } from '../../api/store.mjs'
import { issueSchemaVersion } from '../../api/sqlite/issue-migration.mjs'
import { openSqliteRepository } from '../../api/sqlite/sqlite-repository.mjs'

function temporaryFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sib-issue-v1-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'synthetic.sqlite')
}

function withHandle(handle, run) {
  try {
    return run(handle)
  } finally {
    handle.close()
  }
}

const admin = { id: 1, name: '管理员', role: '项目管理员', projects: [1, 2] }
const developer = { id: 2, name: '开发', role: '开发工程师', projects: [1] }
const sample = {
  id: 41, project: 1, title: '旧标题', description: '第一行\n第二行',
  owner: 0, reporter: 1, state: 0, priority: 2, module: 1, version: 0, environment: 2,
  created: 100, updated: 130, rev: 7, tags: [3, 0, 3], followers: [2, 1],
  history: [
    { user: 1, time: 100, action: '创建', assignedTo: 2 },
    { user: 2, time: 130, text: '评论\0末尾', extension: { old: true } },
    { user: 2, time: 130, action: '变更', fromState: 1, toState: 0 },
    { user: 1, time: 120.25, text: '', assignedTo: null },
  ],
  extension: { source: 'fixture' },
}
const other = { ...sample, id: 69, project: 2, history: [], tags: [], followers: [] }
const original = JSON.stringify(sample, null, 2)

function legacy(file, second = JSON.stringify(other)) {
  withHandle(new DatabaseSync(file), (db) => {
    db.exec(`
      CREATE TABLE issues (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE workspace (key TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE seen (member INTEGER PRIMARY KEY, time INTEGER NOT NULL);
      INSERT INTO seen VALUES (2, 170);
      CREATE TABLE accounts (member INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL,
        salt TEXT NOT NULL, hash BLOB NOT NULL);
      INSERT INTO accounts VALUES (1, 'sample', 'synthetic', X'00FF');
      CREATE TABLE attachments (id INTEGER PRIMARY KEY AUTOINCREMENT, issue INTEGER NOT NULL,
        user INTEGER NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
        width INTEGER, height INTEGER, created INTEGER NOT NULL, data BLOB NOT NULL);
      INSERT INTO attachments VALUES (3, 41, 1, 'file.txt', 'text/plain', 3, NULL, NULL, 130, X'616263');
    `)
    const put = db.prepare('INSERT INTO workspace VALUES (?, ?)')
    put.run('members', JSON.stringify([admin, developer]))
    put.run('projects', JSON.stringify([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]))
    put.run('cookieId', JSON.stringify('test-scope'))
    const insert = db.prepare('INSERT INTO issues VALUES (?, ?)')
    insert.run(41, original)
    insert.run(69, second)
  })
}

const version = (db) => db.prepare('PRAGMA user_version').get().user_version
const count = (db, table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n

test('new SQLite stores use scoped, indexed relations and start without projects, members or issues', () => {
  withHandle(openStore(':memory:'), ({ db, snapshot }) => {
    assert.deepEqual(snapshot().issues, [])
    assert.equal(version(db), issueSchemaVersion)
    assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='issues_legacy_v0'").get(), undefined)
    assert.ok(!db.prepare('PRAGMA table_info(issues)').all().some((c) => c.name === 'data'))
    const plan = (sql) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all().map((r) => r.detail).join()
    assert.match(plan('SELECT * FROM issues WHERE project=1 ORDER BY id DESC'), /issues_project_id/)
    assert.match(plan('SELECT * FROM issues WHERE project=2 AND updated>30'), /issues_project_updated/)
    assert.match(plan('SELECT * FROM issues WHERE project=2 AND created>30'), /issues_project_created/)
    assert.match(plan('SELECT * FROM issue_history WHERE issue_id=41 ORDER BY position'), /PRIMARY KEY/)
    assert.match(plan('SELECT * FROM issue_history WHERE time>30'), /issue_history_time/)
  })
  withHandle(openStore(':memory:'), ({ db, snapshot, getIssue }) => {
    assert.deepEqual(snapshot().projects, [])
    assert.deepEqual(snapshot().members, [])
    assert.equal(count(db, 'issues'), 0)
    assert.equal(getIssue(1), undefined)
  })
})

test('v0 upgrade preserves the aggregate, permissions and unrelated tables across reopens', (t) => {
  const file = temporaryFile(t)
  legacy(file)
  withHandle(openStore(file), ({ db, snapshot, getIssue, get, mutate }) => {
    assert.equal(version(db), issueSchemaVersion)
    assert.deepEqual(snapshot(admin).issues, [other, sample])
    assert.deepEqual(snapshot(developer).issues, [sample])
    assert.equal(snapshot(developer).seen[2], 170)
    assert.equal(get('cookieId'), 'test-scope')
    assert.deepEqual(getIssue(41), sample)
    assert.deepEqual(['issues', 'issue_history', 'issue_followers', 'issue_tags'].map((n) => count(db, n)),
      [2, 4, 2, 3])
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    assert.throws(() => mutate({ actor: 2, kind: 'comment', text: '不可见', targets: [other] }), { status: 404 })
    assert.equal(mutate({ actor: 2, project: 1, kind: 'create', fields: { title: '新建' } }), 70)
    mutate({ actor: 1, kind: 'edit', targets: [sample], fields: { tags: [0, 2], state: 1, owner: 2 } })
    mutate({ actor: 2, kind: 'watch', targets: [sample], watch: false })
    mutate({ actor: 1, kind: 'comment', targets: [sample], text: ' 新评论 ' })
  })
  withHandle(openStore(file), ({ db, getIssue, snapshot }) => {
    const updated = getIssue(41)
    assert.deepEqual(updated.history.slice(0, 4), sample.history)
    assert.equal(updated.history[4].fromState, 0)
    assert.equal(updated.history[4].toState, 1)
    assert.equal(updated.history[4].assignedTo, 2)
    assert.equal(updated.history[5].text, '新评论')
    assert.equal(updated.rev, 8)
    assert.deepEqual(updated.tags, [0, 2])
    assert.deepEqual(updated.followers, [1])
    assert.deepEqual(updated.extension, sample.extension)
    assert.deepEqual(snapshot(admin).issues.map((i) => i.id), [70, 69, 41])
    assert.equal(db.prepare('SELECT data FROM issues_legacy_v0 WHERE id=41').get().data, original)
    assert.equal(db.prepare('SELECT hex(hash) AS value FROM accounts WHERE member=1').get().value, '00FF')
    assert.equal(db.prepare(`SELECT hex(data) AS value FROM attachments JOIN issues ON issues.id=attachments.issue
                             WHERE attachments.id=3`).get().value, '616263')
  })
  withHandle(openSqliteRepository(file), (repo) => {
    assert.deepEqual(repo.listIssues([]), [])
    assert.deepEqual(repo.listIssues([2]), [other])
    assert.equal(repo.listIssues().length, 3)
  })
})

for (const [reason, bad] of [
  ['JSON', '{'],
  ['ID', JSON.stringify(sample)],
  ['内容校验', JSON.stringify({ ...other, priority: '2' })],
  ['history', JSON.stringify({ ...other, history: {} })],
]) {
  test(`failed v0 upgrade (${reason}) rolls back DDL, data and version; repair is retryable`, (t) => {
    const file = temporaryFile(t)
    legacy(file, bad)
    assert.throws(() => openStore(file), new RegExp(reason))
    withHandle(new DatabaseSync(file), (db) => {
      assert.equal(version(db), 0)
      assert.deepEqual(db.prepare('SELECT data FROM issues ORDER BY id').all().map((r) => r.data), [original, bad])
      assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name LIKE 'issue_%' AND name!='issues'").get(), undefined)
      db.prepare('UPDATE issues SET data=? WHERE id=69').run(JSON.stringify(other))
    })
    withHandle(openStore(file), (store) => assert.deepEqual(store.snapshot(admin).issues, [other, sample]))
  })
}

test('unknown versions are refused without reseeding or downgrading', (t) => {
  const file = temporaryFile(t)
  legacy(file)
  withHandle(new DatabaseSync(file), (db) => db.exec('PRAGMA user_version=99'))
  assert.throws(() => openStore(file), /版本/)
  withHandle(new DatabaseSync(file), (db) => {
    assert.equal(version(db), 99)
    assert.equal(db.prepare('SELECT data FROM issues WHERE id=41').get().data, original)
  })
})

test('missing workspace or custom references cannot cause reseeding or redirected foreign keys', (t) => {
  const file = temporaryFile(t)
  legacy(file)
  withHandle(new DatabaseSync(file), (db) => {
    db.exec('CREATE TABLE linked (issue INTEGER REFERENCES issues(id)); INSERT INTO linked VALUES (41)')
  })
  assert.throws(() => openStore(file), /自定义外键/)
  withHandle(new DatabaseSync(file), (db) => {
    assert.equal(db.prepare('PRAGMA foreign_key_list(linked)').get().table, 'issues')
    assert.equal(version(db), 0)
    db.exec("DROP TABLE linked; DELETE FROM workspace WHERE key='members'")
  })
  assert.throws(() => openStore(file), /工作区不完整/)
  withHandle(new DatabaseSync(file), (db) => {
    assert.equal(version(db), 0)
    assert.equal(count(db, 'issues'), 2)
    assert.equal(db.prepare('SELECT data FROM issues WHERE id=41').get().data, original)
    assert.equal(db.prepare("SELECT 1 FROM workspace WHERE key='members'").get(), undefined)
  })
})

test('independent connections reject stale batches and append comments without rewriting history', (t) => {
  const file = temporaryFile(t)
  legacy(file)
  withHandle(openStore(file), (a) => withHandle(openStore(file), (b) => {
    a.db.exec(`
      CREATE TRIGGER no_replay BEFORE DELETE ON issue_history BEGIN SELECT RAISE(ABORT,'rewritten'); END;
      CREATE TRIGGER no_overwrite BEFORE UPDATE ON issue_history BEGIN SELECT RAISE(ABORT,'rewritten'); END;
    `)
    const stale = b.getIssue(41)
    a.mutate({ actor: 1, kind: 'edit', targets: [sample], fields: { title: '抢先写入' } })
    assert.throws(() => b.mutate({
      actor: 1, kind: 'edit', targets: [other, stale], fields: { title: '过期', tags: [4] },
    }), { status: 409 })
    assert.deepEqual(a.getIssue(69), other)
    for (const store of [a, b]) {
      store.mutate({ actor: 2, kind: 'comment', targets: [stale], text: '并发评论' })
    }
    const current = a.getIssue(41)
    assert.equal(current.title, '抢先写入')
    assert.equal(current.rev, 8)
    assert.equal(current.history.length, 7)
    assert.deepEqual(current, b.getIssue(41))
    assert.throws(() => a.saveIssue({ ...current, title: '不能部分保存', tags: [null] }), /NOT NULL/)
    assert.deepEqual(b.getIssue(41), current)
  }))
})

test('two simultaneous editors of an upgraded file commit one revision and one event', async (t) => {
  const file = temporaryFile(t)
  legacy(file)
  const writers = [1, 2].map((actor) => new Worker(new URL('../fixtures/issue-writer.mjs', import.meta.url), {
    workerData: { file, actor, id: sample.id },
  }))
  try {
    const receive = (worker) => once(worker, 'message').then(([value]) => value)
    assert.deepEqual(await Promise.all(writers.map(receive)), [7, 7])
    const results = Promise.all(writers.map(receive))
    for (const worker of writers) worker.postMessage('submit')
    const outcomes = await results
    assert.deepEqual(outcomes.toSorted(), ['conflict', 'saved'])
    withHandle(openStore(file), (store) => {
      const issue = store.getIssue(sample.id)
      const winner = outcomes.indexOf('saved') + 1
      assert.equal(issue.rev, 8)
      assert.equal(issue.title, '写入者' + winner)
      assert.deepEqual(issue.history.slice(0, -1), sample.history)
      assert.equal(issue.history.at(-1).user, winner)
      assert.equal(count(store.db, 'issues_legacy_v0'), 2)
    })
  } finally {
    await Promise.all(writers.map((worker) => worker.terminate()))
  }
})
