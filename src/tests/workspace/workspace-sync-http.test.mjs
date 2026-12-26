import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startService } from '../../api/service.mjs'

function client(service, prefix = '/team/api') {
  let cookie = ''
  async function request(path, body, status = 200) {
    const file = Buffer.isBuffer(body)
    const res = await fetch(service.url + prefix + '/' + path, {
      method: body === null ? 'DELETE' : body ? 'POST' : 'GET',
      headers: {
        cookie,
        'Content-Type': file ? 'application/octet-stream' : 'application/json',
        'X-Sib-Filename': 'sync.log',
      },
      body: file ? body : body ? JSON.stringify(body) : undefined,
    })
    assert.equal(res.status, status, path.split('?')[0])
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    if (status !== 204) return res.json()
  }
  request.events = () => fetch(service.url + prefix + '/events', {
    headers: { cookie }, signal: AbortSignal.timeout(5000),
  })
  return request
}

const since = ({ cursor }) => 'sync?cursor=' + encodeURIComponent(cursor)
const bytes = (json) => Buffer.byteLength(JSON.stringify(json))

test('authenticated SSE, two windows, offline replay, attachments, body sizes and SQLite restart', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'sib-sync-'))
  const options = { filename: join(folder, 'sync.db'), port: 0 }
  let service
  t.after(async () => {
    await service?.close()
    await rm(folder, { recursive: true, force: true })
  })
  service = await startService(options)
  const a = client(service)
  const b = client(service)
  const credentials = { login: 'owner', password: 'sync-test-password' }
  await a('auth/register', { ...credentials, name: '管理员', project: '同步' })
  await b('auth/login', credentials)
  for (let i = 0; i < 30; i++) {
    await a('changes', { kind: 'create', project: 1, fields: { title: '同步记录' + i } })
  }
  const stream = await a.events()
  const reader = stream.body.getReader()
  const event = async () => assert.match(new TextDecoder().decode((await reader.read()).value), /data: sync\n\n/)
  await event()
  const base = await b('sync?limit=200')
  assert.equal(base.more, false)
  const { result: id } = await a('changes', {
    kind: 'create', project: 1, fields: { title: 'sync test' },
  })
  await event()
  await reader.cancel()
  const created = await b(since(base))
  assert.equal(created.type, 'delta')
  assert.deepEqual(created.issues.map((issue) => issue.id), [id])
  const targets = [{ id }]
  await a('changes', { kind: 'comment', targets, text: 'offline' })
  const comment = await a(since(created))
  const legacy = await b('workspace')
  assert.deepEqual(comment.issues, [legacy.issues[0]])
  assert.ok(bytes(comment) < bytes(legacy) / 10)
  await a('changes', { kind: 'watch', targets, watch: true })
  await a('changes', { kind: 'seen' })
  const path = 'issues/' + id + '/attachments'
  const other = 'issues/' + base.issues[0].id + '/attachments'
  const [upload] = await Promise.all([
    a(path, Buffer.from('sample data'), 201),
    a(other, Buffer.from('second file'), 201),
  ])
  const resume = await b(since(created))
  const complete = await b('workspace')
  assert.equal(resume.type, 'delta')
  assert.deepEqual(resume.seen, complete.seen)
  assert.deepEqual(resume.issues.sort((x, y) => y.id - x.id), complete.issues.slice(0, 2))
  assert.equal(resume.issues[0].rev, 1)
  assert.match(resume.issues[0].history.at(-1).action, /上传/)
  await a(path + '/' + upload.id, null, 204)
  const removed = await b(since(resume))
  assert.equal(removed.issues.length, 1)
  assert.match(removed.issues[0].history.at(-1).action, /删除/)
  assert.equal(removed.issues[0].rev, 1)
  const idle = await b(since(removed))
  assert.deepEqual(idle, { type: 'delta', cursor: removed.cursor })
  t.diagnostic(JSON.stringify({ rows: legacy.issues.length, full: bytes(legacy), comment: bytes(comment), idle: bytes(idle) }))
  await service.close()
  service = await startService(options)
  const after = client(service)
  await after('auth/login', credentials)
  const reset = await after(since(removed))
  assert.equal(reset.type, 'reset')
  assert.deepEqual(reset.issues[0], removed.issues[0])
})

test('authenticated pages recheck grants; account cursors, seen and history stay isolated', async (t) => {
  const service = await startService({ filename: ':memory:', port: 0 })
  t.after(() => service.close())
  const admin = client(service)
  const dev = client(service)
  const legacy = client(service, '/api')
  const password = 'local-sync-test-passphrase'
  await dev('sync', undefined, 401)
  await admin('auth/register', { login: 'admin', name: '管理员', password, project: '公开' })
  await admin('changes', { kind: 'project', name: '受限' })
  const create = (project, title) => admin('changes', { kind: 'create', project, fields: { title } })
  await create(1, '一个')
  await create(1, '两个')
  const { result: hidden } = await create(2, '机密')
  const role = '开发工程师'
  const { code } = await admin('admin/invites', { project: 1, role })
  const before = await admin('sync')
  const { member } = await dev('auth/register', { login: 'dev', name: '成员', password, code })
  const joined = await admin(since(before))
  assert.equal(joined.type, 'delta')
  assert.equal(joined.members.at(-1).id, member)
  const current = await dev(since(before))
  assert.equal(current.type, 'reset')
  assert.deepEqual(current.issues, (await dev('workspace')).issues)
  await legacy(since(current), undefined, 401)
  await admin('changes', { kind: 'comment', targets: [{ id: hidden }], text: '机密评论' })
  await admin('changes', { kind: 'seen' })
  const invisible = await dev(since(current))
  assert.deepEqual(Object.keys(invisible).sort(), ['cursor', 'type'])
  const grant = (projects) => admin('admin/member', { id: member, role, projects })
  await grant([1, 2])
  const expanded = await dev(since(invisible) + '&limit=1')
  assert.equal(expanded.type, 'reset')
  assert.equal(expanded.issues[0].id, hidden)
  assert.ok(expanded.more)
  await grant([1])
  const restricted = await dev(since(expanded))
  assert.equal(restricted.type, 'reset')
  assert.deepEqual(restricted.issues, current.issues)
  assert.deepEqual(restricted.projects, current.projects)
  assert.doesNotMatch(JSON.stringify(restricted), /机密|受限/)
  await grant([])
  await dev(since(restricted), undefined, 401)
})
