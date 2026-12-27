import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { attachmentFiles } from '../../api/attachments/attachment-files.mjs'
import { attachmentSource } from '../../api/postgres/import-attachments.mjs'
import { openAttachmentStorage } from '../../api/sqlite/attachment-storage.mjs'
import { startService } from '../../api/service.mjs'
import { openStore } from '../../api/store.mjs'
import { png } from '../fixtures/attachment-png.mjs'

const log = Buffer.from('测试日志\r\nline 2')
const tool = fileURLToPath(new URL('../../api/migrate-attachments.mjs', import.meta.url))
const bytes = async (response) => Buffer.from(await response.arrayBuffer())
const attachments = (id) => `issues/${id}/attachments`

function database(filename, fn) {
  const db = new DatabaseSync(filename)
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

function filesIn(filename, root) {
  return database(filename, (db) => {
    const { namespace } = db.prepare('SELECT namespace FROM attachment_storage').get()
    const dir = join(root, namespace)
    const refs = db.prepare(`
      SELECT a.id, length(a.data) AS bytes, f.key, f.sha256 FROM attachments a
      LEFT JOIN attachment_files f ON f.attachment=a.id ORDER BY a.id
    `).all()
    return { dir, refs, paths: refs.map(({ key }) => key && join(dir, key + '.bin')) }
  })
}

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'sib-attachments-'))
  const root = join(temp, 'private files')
  const base = join(temp, 'test.sqlite')
  const filename = base + '.team'
  const previous = {}
  for (const key of Object.keys(process.env).filter((key) => key.startsWith('SIB_'))) {
    previous[key] = process.env[key]
    delete process.env[key]
  }
  process.env.SIB_ATTACHMENT_ROOT = root
  let service
  async function stop() {
    await service?.close()
    service = null
  }
  t.after(async () => {
    await stop()
    delete process.env.SIB_ATTACHMENT_ROOT
    Object.assign(process.env, previous)
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  })
  async function start(file = base) {
    await stop()
    service = await startService({ filename: file, host: '127.0.0.1', port: 0 })
  }
  function client() {
    let cookie = ''
    return async (path, { body, name, kind, method = body ? 'POST' : 'GET', status = name ? 201 : 200 } = {}) => {
      const response = await fetch(service.url + '/team/api/' + path, {
        method,
        headers: {
          cookie,
          'Content-Type': name ? 'application/octet-stream' : 'application/json',
          ...(name && { 'X-Sib-Filename': encodeURIComponent(name) }),
          ...(kind && { 'X-Sib-Attachment-Kind': kind }),
        },
        body: name ? body : JSON.stringify(body),
      })
      assert.equal(response.status, status, method + ' ' + path)
      if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
      return response.headers.get('content-type')?.includes('application/json') ? response.json() : response
    }
  }
  function cli(mode, { confirm = false, status = 0, file = filename } = {}) {
    const args = [tool, mode, file]
    if (confirm) args.push('--confirm')
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 })
    assert.equal(result.status, status, result.stderr || result.stdout)
    return status === 1 ? result.stderr : JSON.parse(result.stdout)
  }
  return { temp, root, filename, start, stop, client, cli }
}

async function createIssue(call) {
  await call('auth/register', {
    body: { login: 'owner', name: '管理员', password: 'test-only-123456', project: 'A' },
  })
  await call('changes', { body: { kind: 'create', project: 1, fields: { title: '上传测试' } } })
  return (await call('workspace')).issues[0]
}

test('memory ignores file configuration; SQLite defaults to BLOB and mixed uploads survive restart', async (t) => {
  const { filename, root, start, stop, client } = fixture(t)
  const owner = client()
  await start(':memory:')
  const path = attachments((await createIssue(owner)).id)
  await owner(path, { name: 'a.log', body: log })
  assert.deepEqual(await bytes(await owner(path + '/1')), log)
  assert.equal(existsSync(root), false)
  process.env.SIB_ATTACHMENT_ROOT = 'relative'
  database(filename, (db) => assert.throws(() => openAttachmentStorage(db), /绝对路径/))
  delete process.env.SIB_ATTACHMENT_ROOT
  await start()
  await createIssue(owner)
  const old = await owner(path, { name: 'a.log', body: log })
  await stop()
  assert.equal(existsSync(root), false)
  database(filename, (db) => {
    assert.deepEqual(Buffer.from(db.prepare('SELECT data FROM attachments').get().data), log)
  })
  process.env.SIB_ATTACHMENT_ROOT = root
  await start()
  const file = await owner(path, { name: 'a.log', body: log })
  await start()
  assert.deepEqual((await owner(path)).attachments, [old, file])
  assert.deepEqual(await bytes(await owner(path + '/1')), log)
  assert.deepEqual(await bytes(await owner(path + '/2')), log)
  const { refs, paths } = filesIn(filename, root)
  assert.deepEqual(refs.map((ref) => ref.bytes), [log.length, 0])
  assert.equal(refs[0].key, null)
  assert.equal(refs[1].sha256, createHash('sha256').update(log).digest('hex'))
  assert.deepEqual(readFileSync(paths[1]), log)
  await owner(path + '/1', { method: 'DELETE', status: 204 })
  assert.ok(existsSync(paths[1]))
})

test('independent teams isolate files, enforce project access and preserve history and revisions', async (t) => {
  const { temp, filename, root, start, client } = fixture(t)
  const other = join(temp, 'second.sqlite')
  await start(other)
  const owner = client()
  const admin = client()
  const dev = client()
  const issue = await createIssue(owner)
  const path = attachments(issue.id)
  const first = await owner(path, { name: '日志.log', body: log })
  await owner(path, { name: '日志.log', body: log })
  await owner(path, { name: '../x.log', body: log, status: 400 })
  await owner(path, { name: 'x.log', body: '<svg/>', status: 415 })
  await owner(path, { name: 'x.log', body: Buffer.alloc(5242881, 65), status: 413 })
  await start()
  const password = 'test-only-123456'
  await admin('auth/register', { body: { login: 'owner', name: '甲', password, project: 'A' } })
  await admin('changes', { body: { kind: 'project', name: 'B' } })
  const { result } = await admin('changes', {
    body: { kind: 'create', project: 2, fields: { title: '项目 B' } },
  })
  const team = attachments(result)
  const image = await admin(team, { name: '截图.png', kind: 'current-output', body: png })
  assert.equal(image.id, first.id)
  assert.equal(image.width, 3)
  assert.equal(image.height, 2)
  assert.doesNotMatch(JSON.stringify(await admin(team)), /sha256|key|data|namespace|\.bin/)
  await dev(team, { status: 401 })
  const { code } = await admin('admin/invites', { body: { role: '开发工程师', project: 1 } })
  const { member } = await dev('auth/register', { body: { login: 'dev', name: '乙', password, code } })
  await dev(team, { status: 404 })
  await dev(team + '/1?preview=1', { status: 404 })
  await dev(team, { name: 'x.log', body: log, status: 404 })
  await dev(team, { name: 'x.png', kind: 'current-output', body: png, status: 404 })
  await dev(team + '/1', { method: 'DELETE', status: 404 })
  await admin('admin/member', { body: { id: member, role: '开发工程师', projects: [1, 2] } })
  assert.equal((await dev(team)).attachments[0].canDelete, false)
  await dev(team + '/1', { method: 'DELETE', status: 403 })
  const a = filesIn(other + '.team', root)
  const b = filesIn(filename, root)
  assert.notEqual(a.dir, b.dir)
  assert.notEqual(a.paths[0], a.paths[1])
  assert.equal(readdirSync(a.dir).length, 2)
  assert.equal(readdirSync(b.dir).length, 1)
  assert.match(b.refs[0].key, /^[0-9a-f-]{36}$/)
  assert.deepEqual(readFileSync(b.paths[0]), png)
  await start()
  assert.equal((await dev(team)).attachments[0].kind, 'current-output')
  const preview = await dev(team + '/1?preview=1')
  assert.match(preview.headers.get('content-disposition'), /^inline/)
  assert.deepEqual(await bytes(preview), png)
  const download = await admin(team + '/1')
  assert.match(download.headers.get('content-disposition'), /^attachment/)
  assert.deepEqual(await bytes(download), png)
  await start(other)
  assert.deepEqual(await bytes(await owner(path + '/1')), log)
  const after = (await owner('workspace')).issues.find((item) => item.id === issue.id)
  assert.equal(after.rev, issue.rev)
  assert.equal(after.history.length, issue.history.length + 2)
  await start()
  await admin(team + '/1', { method: 'DELETE', status: 204 })
  assert.equal(existsSync(b.paths[0]), false)
  assert.equal(filesIn(filename, root).refs.length, 0)
  assert.ok(existsSync(a.paths[0]))
})

test('only UUID files inside the original database directory can be read, created or removed', (t) => {
  const { root } = fixture(t)
  const id = randomUUID()
  const other = randomUUID()
  const a = attachmentFiles(root, id, { create: true })
  const b = attachmentFiles(root, other, { create: true })
  const file = b.write(log)
  const badKey = '../' + other + '/' + file.key
  assert.throws(() => attachmentFiles(root, '../' + other))
  assert.throws(() => a.read({ ...file, key: badKey }))
  assert.throws(() => a.remove(badKey))
  const dir = join(root, id)
  renameSync(dir, dir + '-old')
  symlinkSync(join(root, other), dir, 'junction')
  assert.throws(() => a.read(file))
  assert.throws(() => a.write(log))
  assert.throws(() => a.remove(file.key))
  assert.deepEqual(b.read(file), log)
  assert.deepEqual(b.keys(), [file.key])
})

test('disk and SQL failures roll back writes, while post-commit unlink failures leave recoverable orphans', async (t) => {
  const { filename, root, start, stop, client, cli } = fixture(t)
  const errors = t.mock.method(console, 'error', () => {})
  const warnings = t.mock.method(console, 'warn', () => {})
  await start()
  const owner = client()
  const issue = await createIssue(owner)
  const path = attachments(issue.id)
  const { dir } = filesIn(filename, root)
  const offline = dir + '-offline'
  const sql = (query) => database(filename, (db) => db.exec(query))
  renameSync(dir, offline)
  const failure = await owner(path, { name: 'a.log', body: log, status: 500 })
  assert.ok(!failure.message.includes(root))
  renameSync(offline, dir)
  // Fail COMMIT after both the new file and the issue history have been written.
  sql(`CREATE TABLE veto (id INTEGER REFERENCES attachments(id) DEFERRABLE INITIALLY DEFERRED);
       CREATE TRIGGER fail_link AFTER INSERT ON attachment_files
       BEGIN INSERT INTO veto VALUES(-1); END`)
  await owner(path, { name: 'a.log', body: log, status: 500 })
  sql('DROP TRIGGER fail_link; DROP TABLE veto')
  assert.deepEqual(readdirSync(dir), [])
  assert.deepEqual((await owner(path)).attachments, [])
  assert.deepEqual((await owner('workspace')).issues.find((i) => i.id === issue.id), issue)
  const live = await owner(path, { name: 'a.log', body: log })
  const item = path + '/' + live.id
  const [file] = filesIn(filename, root).paths
  sql(`CREATE TRIGGER fail_delete BEFORE DELETE ON attachments
       BEGIN SELECT RAISE(ABORT, 'test delete rollback'); END`)
  await owner(item, { method: 'DELETE', status: 500 })
  sql('DROP TRIGGER fail_delete')
  assert.deepEqual((await owner(path)).attachments, [live])
  assert.deepEqual(await bytes(await owner(item)), log)
  writeFileSync(file, Buffer.alloc(log.length, 65))
  await owner(item, { status: 503 })
  writeFileSync(file, log)
  assert.deepEqual(await bytes(await owner(item)), log)
  assert.ok(errors.mock.callCount() >= 4)
  await owner(path, { name: 'b.log', body: log })
  const [, second] = filesIn(filename, root).paths
  renameSync(dir, offline)
  await owner(item, { method: 'DELETE', status: 204 })
  renameSync(offline, dir)
  assert.ok(warnings.mock.callCount())
  await owner(item, { status: 404 })
  assert.ok(existsSync(file))
  await stop()
  const unrelated = join(dir, 'notes.bin')
  const namespace = randomUUID()
  attachmentFiles(root, namespace, { create: true })
  const otherLibrary = join(root, namespace, randomUUID() + '.bin')
  for (const path of [unrelated, otherLibrary]) writeFileSync(path, log)
  assert.equal(cli('verify', { status: 2 }).orphans.length, 1)
  assert.match(cli('clean-orphans', { status: 1 }), /--confirm/)
  assert.ok(existsSync(file))
  assert.equal(cli('clean-orphans', { confirm: true }).cleaned, 1)
  assert.equal(existsSync(file), false)
  for (const path of [unrelated, otherLibrary, second]) assert.deepEqual(readFileSync(path), log)
  assert.equal(cli('verify').verified, 1)
  assert.equal(cli('clean-orphans', { confirm: true }).cleaned, 0)
})

function legacyDatabase(filename) {
  const store = openStore(filename)
  try {
    store.set('projects', [{ id: 1, name: 'A' }])
    store.set('members', [{ id: 2, name: '上传者', role: '开发工程师', projects: [1] }])
    const id = store.mutate({ actor: 2, project: 1, kind: 'create', fields: { title: '迁移测试' } })
    store.db.exec(`CREATE TABLE attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, issue INTEGER NOT NULL, user INTEGER NOT NULL,
      name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER,
      created INTEGER NOT NULL, data BLOB NOT NULL
    )`)
    const add = store.db.prepare('INSERT INTO attachments VALUES(NULL,?,2,?,?,?,?,?,123,?)')
    add.run(id, 'old.txt', 'text/plain', log.length, null, null, log)
    add.run(id, 'old.png', 'image/png', png.length, 3, 2, png)
    return attachments(id)
  } finally {
    store.close()
  }
}

test('legacy kinds, current output and sync survive BLOB migration, restart and PostgreSQL export', async (t) => {
  const { filename, root, start, stop, client, cli } = fixture(t)
  const path = legacyDatabase(filename)
  const readExport = () => database(filename, (db) => {
    db.exec('PRAGMA query_only=ON')
    const source = attachmentSource(db)
    assert.ok(source.columns.includes('kind'))
    return [...source.rows()]
  })
  assert.deepEqual(readExport().map((row) => row.kind), ['general', 'general'])
  delete process.env.SIB_ATTACHMENT_ROOT
  await start()
  const owner = client()
  await owner('auth/register', {
    body: { login: 'owner', name: '管理员', password: 'test-only-123456', project: 'A' },
  })
  const existing = (await owner(path)).attachments
  assert.deepEqual(existing.map((file) => file.kind), ['general', 'general'])
  const before = await owner('sync')
  const chart = await owner(path, { name: 'old.png', kind: 'current-output', body: png })
  const delta = await owner('sync?cursor=' + encodeURIComponent(before.cursor))
  assert.equal(delta.type, 'delta')
  assert.equal(delta.issues.length, 1)
  assert.equal(delta.issues[0].rev, before.issues[0].rev)
  assert.equal(delta.issues[0].history.at(-1).action, '上传了电流输出图「old.png」')
  assert.doesNotMatch(JSON.stringify(delta), /iVBOR|sha256/)
  await stop()

  database(filename, (db) => {
    assert.throws(() => db.exec("UPDATE attachments SET kind='current-output' WHERE id=1"), /CHECK/)
    assert.throws(() => db.exec("UPDATE attachments SET kind='other' WHERE id=2"), /CHECK/)
  })
  process.env.SIB_ATTACHMENT_ROOT = root
  assert.equal(cli('copy').copied, 3)
  assert.equal(cli('prune-blobs', { confirm: true }).pruned, 3)
  const rows = readExport()
  assert.deepEqual(rows.map((row) => row.kind), ['general', 'general', 'current-output'])
  assert.deepEqual(rows[2].data, png)
  await start()
  assert.deepEqual((await owner(path)).attachments, [...existing, chart])
  assert.deepEqual(await bytes(await owner(path + '/' + chart.id)), png)
  const resumed = await owner('sync')
  await owner(path + '/' + chart.id, { method: 'DELETE', status: 204 })
  const removed = await owner('sync?cursor=' + encodeURIComponent(resumed.cursor))
  assert.equal(removed.type, 'delta')
  assert.equal(removed.issues[0].history.at(-1).action, '删除了电流输出图「old.png」')
  assert.deepEqual((await owner(path)).attachments, existing)
})

test('offline CLI resumes legacy migration, verifies both copies and requires explicit, atomic BLOB pruning', async (t) => {
  const { filename, root, cli, client, start, stop } = fixture(t)
  const path = legacyDatabase(filename)
  const owner = client()
  const blob = (id) =>
    database(filename, (db) => Buffer.from(db.prepare('SELECT data FROM attachments WHERE id=?').get(id).data))
  const sql = (query) => database(filename, (db) => db.exec(query))
  const typo = filename + '.missing'
  cli('copy', { file: typo, status: 1 })
  assert.equal(existsSync(typo), false)
  sql('UPDATE attachments SET size=size+1 WHERE id=2')
  assert.match(cli('copy', { status: 1 }), /#2/)
  const partial = filesIn(filename, root)
  assert.deepEqual(readFileSync(partial.paths[0]), log)
  assert.equal(partial.paths[1], null)
  assert.deepEqual(blob(1), log)
  assert.deepEqual(blob(2), png)
  sql('UPDATE attachments SET size=size-1 WHERE id=2')
  assert.equal(cli('verify', { status: 2 }).legacy, 1)
  assert.match(cli('prune-blobs', { confirm: true, status: 1 }), /未迁移/)
  assert.equal(cli('copy').copied, 1)
  const complete = filesIn(filename, root)
  assert.equal(complete.paths[0], partial.paths[0])
  assert.equal(cli('copy').copied, 0)
  assert.deepEqual(filesIn(filename, root).paths, complete.paths)
  assert.equal(cli('verify').retained, 2)
  assert.match(cli('prune-blobs', { status: 1 }), /--confirm/)
  writeFileSync(complete.paths[1], Buffer.alloc(png.length, 65))
  assert.match(cli('verify', { status: 1 }), /#2/)
  assert.match(cli('copy', { status: 1 }), /#2/)
  assert.match(cli('prune-blobs', { confirm: true, status: 1 }), /#2/)
  assert.deepEqual(blob(1), log)
  assert.deepEqual(blob(2), png)
  unlinkSync(complete.paths[1])
  assert.equal(cli('copy').repaired, 1)
  const repaired = filesIn(filename, root)
  assert.notEqual(repaired.paths[1], complete.paths[1])
  assert.deepEqual(readFileSync(repaired.paths[1]), png)
  sql('UPDATE attachments SET data=zeroblob(size) WHERE id=1')
  assert.match(cli('prune-blobs', { confirm: true, status: 1 }), /#1/)
  database(filename, (db) => db.prepare('UPDATE attachments SET data=? WHERE id=1').run(log))
  delete process.env.SIB_ATTACHMENT_ROOT
  await start()
  await owner('auth/register', {
    body: { login: 'owner', name: '管理员', password: 'test-only-123456', project: 'A' },
  })
  assert.deepEqual(await bytes(await owner(path + '/1')), log)
  await owner(path + '/1', { method: 'DELETE', status: 503 })
  await stop()
  process.env.SIB_ATTACHMENT_ROOT = root
  assert.equal(cli('verify').verified, 2)
  assert.equal(cli('prune-blobs', { confirm: true }).pruned, 2)
  assert.equal(cli('prune-blobs', { confirm: true }).pruned, 0)
  assert.equal(cli('verify').retained, 0)
  assert.equal(blob(1).length + blob(2).length, 0)
  const restored = root + '-restored'
  renameSync(root, restored)
  cli('copy', { status: 1 })
  assert.equal(existsSync(root), false)
  process.env.SIB_ATTACHMENT_ROOT = restored
  assert.equal(cli('verify').verified, 2)
  await start()
  assert.deepEqual(await bytes(await owner(path + '/1')), log)
  assert.deepEqual(await bytes(await owner(path + '/2?preview=1')), png)
  await stop()
  delete process.env.SIB_ATTACHMENT_ROOT
  t.mock.method(console, 'error', () => {})
  await start()
  await owner(path + '/1', { status: 503 })
  await owner(path + '/1', { method: 'DELETE', status: 503 })
  await stop()
  process.env.SIB_ATTACHMENT_ROOT = restored
  unlinkSync(filesIn(filename, restored).paths[1])
  assert.match(cli('copy', { status: 1 }), /#2/)
  assert.match(cli('verify', { status: 1 }), /#2/)
})
