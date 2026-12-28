import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readdir } from 'node:fs/promises'
import { fixtureStore } from '../fixtures/store.mjs'
import { startService } from '../../api/service.mjs'
import { openPostgres } from '../../api/postgres/connection.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'
import { png } from '../fixtures/attachment-png.mjs'

function request(service) {
  let cookie
  return async (path, body, headers) => {
    const file = Buffer.isBuffer(body)
    const res = await fetch(service.url + '/team/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        cookie: cookie || '',
        'content-type': file ? 'application/octet-stream' : 'application/json',
        'x-sib-filename': 'transfer.log',
        ...headers,
      },
      body: file ? body : JSON.stringify(body),
    })
    assert.ok(res.ok, path + ': ' + res.status)
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie
    return res.headers.get('content-type')?.includes('application/json') ? res.json() : res.text()
  }
}

test('a team can migrate before the administrator creates the first project', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const base = join(root, 'setup.sqlite')
  const owner = { login: 'owner', password: 'setup-import-test', name: '管理员' }
  delete process.env.SIB_SETUP_KEY
  const source = await startService({ filename: base, port: 0 })
  try {
    await request(source)('auth/register', { ...owner, project: '   ' })
  } finally {
    await source.close()
  }
  const counts = await migrateTeam({ filename: base + '.team', url, importing: true })
  assert.equal(counts.projects, 0)
  const target = await startService({ filename: ':memory:', port: 0, teamPostgresUrl: url })
  try {
    const admin = request(target)
    await admin('auth/login', owner)
    assert.deepEqual((await admin('workspace')).projects, [])
    assert.equal((await admin('changes', { kind: 'project', name: '迁移后创建' })).result, 1)
  } finally {
    await target.close()
  }
})

test('PostgreSQL preserves current output through import, verification and native uploads', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const base = join(root, 'output.sqlite')
  const filename = base + '.team'
  const owner = { login: 'owner', password: 'output-import-test', project: '项目', name: '成员' }
  const path = 'issues/1/attachments'
  const image = { 'x-sib-filename': 'wave.png' }
  const chart = { ...image, 'x-sib-attachment-kind': 'current-output' }
  delete process.env.SIB_SETUP_KEY
  delete process.env.SIB_ATTACHMENT_ROOT
  const source = await startService({ filename: base, port: 0 })
  let expected
  try {
    const call = request(source)
    await call('auth/register', owner)
    await call('changes', { kind: 'create', project: 1, fields: { title: '电流异常' } })
    expected = [await call(path, png, image), await call(path, png, chart)]
  } finally {
    await source.close()
  }
  await migrateTeam({ filename, url, importing: true })
  const db = await openPostgres(url)
  try {
    await db.write((tx) => tx.query("UPDATE attachments SET kind='general' WHERE id=2"))
    await assert.rejects(migrateTeam({ filename, url }), /attachments/)
    await db.write((tx) => tx.query("UPDATE attachments SET kind='current-output' WHERE id=2"))
    await migrateTeam({ filename, url })
  } finally {
    await db.close()
  }
  const target = await startService({ filename: ':memory:', port: 0, teamPostgresUrl: url })
  try {
    const call = request(target)
    await call('auth/login', owner)
    assert.deepEqual((await call(path)).attachments, expected)
    const added = await call(path, png, chart)
    assert.equal(added.kind, 'current-output')
    assert.deepEqual((await call(path)).attachments, [...expected, added])
  } finally {
    await target.close()
  }
})

test('offline import verifies content, retains ids and rejects merges, broken files and demo data', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const base = join(root, 'source.sqlite')
  const filename = base + '.team'
  const transfer = (importing) => migrateTeam({ filename, url, importing })
  const owner = { login: 'owner', password: 'offline-migration-test', project: '初始', name: '成员甲' }
  const create = { kind: 'create', project: 1, fields: { title: 'imported', tags: [1, 2, 1] } }
  const file = 'issues/1/attachments'
  delete process.env.SIB_SETUP_KEY
  process.env.SIB_ATTACHMENT_ROOT = join(root, 'assets')
  const source = await startService({ filename: base, port: 0 })
  let expected, pending
  try {
    const call = request(source)
    await call('auth/register', owner)
    const invite = { role: '开发工程师', project: 1 }
    const { code } = await call('admin/invites', invite)
    await request(source)('auth/register', { ...owner, code, name: '成员乙', login: 'second' })
    pending = await call('admin/invites', invite)
    const { result: parentId } = await call('changes', { kind: 'project', name: '上级' })
    await call('changes', { kind: 'rename', project: 1, name: owner.project, parentId })
    await call('changes', create)
    await call('changes', { kind: 'comment', targets: [{ id: 1 }], text: 'note' })
    await call('changes', { kind: 'edit', targets: [{ id: 1, rev: 1 }], fields: { state: 1 } })
    await call('changes', { kind: 'seen' })
    await call(file, Buffer.from('source bytes'))
    expected = await call('workspace')
  } finally {
    await source.close()
  }
  fixtureStore(base, 1).close()
  await assert.rejects(migrateTeam({ filename: base, url, importing: true }))
  const correct = process.env.SIB_ATTACHMENT_ROOT
  process.env.SIB_ATTACHMENT_ROOT = join(root, 'wrong')
  await assert.rejects(transfer(true))
  process.env.SIB_ATTACHMENT_ROOT = correct
  const counts = await transfer(true)
  assert.equal(counts.members, 2)
  assert.equal(counts.issue_history, 4)
  assert.equal(counts.attachments, 1)
  assert.deepEqual(await transfer(false), counts)
  await assert.rejects(transfer(true), /非空/)
  const db = await openPostgres(url)
  try {
    assert.equal((await db.read((tx) => tx.one('SELECT count(*) AS n FROM sessions'))).n, 0)
    await db.write((tx) => tx.query('UPDATE projects SET "parentId"=NULL WHERE id=1'))
    await assert.rejects(transfer(false), /projects/)
    await db.write((tx) => tx.query('UPDATE projects SET "parentId"=2 WHERE id=1'))
    await db.write((tx) => tx.query("UPDATE issues SET title='changed'"))
    await assert.rejects(transfer(false), /issues/)
    await db.write((tx) => tx.query("UPDATE issues SET title='imported'"))
  } finally {
    await db.close()
  }
  const sqlite = new DatabaseSync(filename, { readOnly: true })
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM sessions').get().n, 2)
  sqlite.close()

  const target = await startService({ filename: ':memory:', port: 0, teamPostgresUrl: url })
  try {
    const call = request(target)
    await call('auth/login', owner)
    assert.deepEqual(await call('workspace'), expected)
    assert.equal(await call(file + '/1'), 'source bytes')
    assert.equal((await call(file, Buffer.from('new'))).id, 2)
    assert.equal(await call(file + '/2'), 'new')
    const control = await openPostgres(url)
    try {
      const { namespace } = await control.read((tx) => tx.one('SELECT namespace FROM settings'))
      const directory = join(correct, namespace)
      const before = await readdir(directory)
      assert.equal(before.length, 1)
      await control.write((tx) => tx.query('ALTER TABLE attachments ADD CONSTRAINT deny_new CHECK (id<=2)'))
      await assert.rejects(call(file, Buffer.from('must rollback')), /500/)
      assert.deepEqual(await readdir(directory), before)
      assert.equal((await call(file)).attachments.length, 2)
    } finally {
      await control.close()
    }
    assert.equal((await call('changes', create)).result, 2)
    const registration = { ...owner, code: pending.code, name: '成员丙', login: 'third' }
    assert.equal((await request(target)('auth/register', registration)).member, 100003)
  } finally {
    await target.close()
  }
})

test('legacy SQLite JSON and BLOB migrate on a private copy, preserving explicit nulls and order', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'legacy.sqlite.team')
  delete process.env.SIB_SETUP_KEY
  delete process.env.SIB_ATTACHMENT_ROOT
  const source = await startService({ filename: join(root, 'legacy.sqlite'), port: 0 })
  let original
  try {
    const call = request(source)
    await call('auth/register', { login: 'legacy', password: 'legacy-password', project: '项目', name: '成员' })
    await call('changes', { kind: 'create', project: 1, fields: { title: '旧库' } })
    await call('issues/1/attachments', Buffer.from('blob'))
    original = (await call('workspace')).issues[0]
  } finally {
    await source.close()
  }
  original.title = 'nul\0text'
  original.created = 1234.5
  original.history.push({ user: 100001, time: 42.5, text: 'nul\0text', action: null, custom: true })
  original.extraFlag = { enabled: true }
  const legacy = new DatabaseSync(filename)
  legacy.exec(`
    ALTER TABLE attachments DROP COLUMN kind;
    DROP TABLE issue_history;
    DROP TABLE issue_followers;
    DROP TABLE issue_tags;
    DROP TABLE issues;
    CREATE TABLE issues(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
    PRAGMA user_version=0;
  `)
  legacy.prepare('INSERT INTO issues VALUES (?,?)').run(1, JSON.stringify(original))
  legacy.close()
  const counts = await migrateTeam({ filename, url, importing: true })
  assert.deepEqual(await migrateTeam({ filename, url }), counts)
  const check = new DatabaseSync(filename, { readOnly: true })
  assert.equal(check.prepare('PRAGMA user_version').get().user_version, 0)
  assert.equal(check.prepare('SELECT data FROM issues').get().data, JSON.stringify(original))
  check.close()

  const store = await openTeamPostgres(url)
  try {
    const row = await store.accounts.byLogin('legacy')
    await store.accounts.login(row, { previous: '', digest: 'sample', expires: Date.now() + 60000 })
    const snapshot = () => store.snapshot(null, 'sample').then((data) => data.issues[0])
    assert.deepEqual(await snapshot(), original)
    await store.mutate({ kind: 'comment', targets: [{ id: 1 }], actor: row.member, text: 'new' }, 'sample')
    const updated = await snapshot()
    assert.deepEqual(updated.history.slice(0, -1), original.history)
    assert.equal(updated.history.at(-1).text, 'new')
    const bytes = await store.attachments.download({ issue: 1, id: 1, session: 'sample' })
    assert.equal(bytes.data.toString(), 'blob')
    assert.equal((await store.attachments.list({ issue: 1, session: 'sample' })).files[0].kind, 'general')
    const second = await store.mutate({
      kind: 'create', project: 1, actor: row.member, fields: { title: 'constraint target' },
    }, 'sample')
    const db = await openPostgres(url)
    try {
      await db.write((tx) => tx.query('ALTER TABLE issues ADD CONSTRAINT reject_batch CHECK (id<>2 OR priority<>0)'))
      const version = await store.eventTransport.version()
      await assert.rejects(store.mutate({
        kind: 'edit', actor: row.member, fields: { priority: 0 },
        targets: [{ id: 1, rev: 1 }, { id: second, rev: 1 }],
      }, 'sample'), /23514/)
      assert.equal(await store.eventTransport.version(), version)
      const all = await store.snapshot(null, 'sample')
      assert.deepEqual(all.issues[1], updated)
    } finally {
      await db.close()
    }
  } finally {
    await store.close()
  }
})
