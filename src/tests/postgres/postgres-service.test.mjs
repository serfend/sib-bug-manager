import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { startService } from '../../api/service.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const password = 'only-for-generated-tests'
const setup = { login: 'owner', password, project: '主项目', name: '管理员' }
const invite = { project: 1, role: '开发工程师' }

function client(service) {
  let cookie = ''
  return async (path, body, status = 200, method = body ? 'POST' : 'GET') => {
    const file = Buffer.isBuffer(body)
    const response = await fetch(service.url + '/team/api/' + path, {
      headers: {
        cookie,
        'content-type': file ? 'application/octet-stream' : 'application/json',
        'x-sib-filename': 'test.log',
      },
      body: file ? body : JSON.stringify(body),
      method,
    })
    if (status) assert.equal(response.status, status, path + ' returned ' + response.status)
    if (!status) {
      await response.body?.cancel()
      return response.status
    }
    const set = response.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    return response.headers.get('content-type')?.includes('application/json') ? response.json() : response.text()
  }
}
const create = (request, title, project = 1) =>
  request('changes', { kind: 'create', project, fields: { title, tags: [2, 2, 0] } }).then((r) => r.result)
const edit = (id, rev, fields) => ({ kind: 'edit', targets: [{ id, rev }], fields })

test('PostgreSQL team over HTTP: competing writers, ACLs, history, attachments and sessions', isolated, async (t) => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'unused.sqlite')
  const options = { filename, port: 0, teamPostgresUrl: url }
  delete process.env.SIB_SETUP_KEY
  delete process.env.SIB_ATTACHMENT_ROOT
  await assert.rejects(startService({ ...options, teamPostgresUrl: url.replace(/:[^:]+@/, ':wrong@') }),
    /PostgreSQL/)
  assert.equal(existsSync(filename + '.team'), false)
  const a = await startService(options)
  let b
  try {
    b = await startService(options)
    assert.equal(existsSync(filename + '.team'), false)
    const admin = client(a)
    const peer = client(b)
    const dev = client(b)
    await dev('workspace', undefined, 401)
    const setupRace = await Promise.all([admin, peer].map((call) => call('auth/register', setup, null)))
    assert.equal(setupRace.filter((s) => s === 200).length, 1)
    assert.ok(setupRace.every((s) => [200, 403, 409].includes(s)))
    await admin('auth/login', setup)
    await peer('auth/login', setup)
    const { member } = await admin('auth/status')
    const { code } = await admin('admin/invites', invite)
    const reg = { name: '成员', login: 'dev', password, code }
    const invited = await Promise.all([a, b].map((server) => client(server)('auth/register', reg, null)))
    assert.deepEqual(invited.sort(), [200, 403])
    const { member: id } = await dev('auth/login', reg)
    await dev('changes', { actor: member, kind: 'seen' }, 409)
    await dev('admin/invites', invite, 403)
    await admin('changes', { kind: 'project', name: '受限项目' })
    const hidden = await create(peer, 'restricted', 2)
    const first = await create(admin, 'public')
    const second = await create(admin, 'public2')
    const initial = await admin('sync?limit=1')
    assert.equal(initial.type, 'reset')
    assert.deepEqual(initial.issues.map((i) => i.id), [second])
    const next = await peer('sync?cursor=' + initial.cursor)
    assert.equal(next.type, 'page')
    assert.deepEqual(next.issues.map((i) => i.id), [first, hidden])
    const scoped = await dev('sync')
    assert.deepEqual(scoped.issues.map((i) => i.id), [second, first])
    await dev('changes', { kind: 'create', project: 2, fields: { title: 'reject' } }, 403)
    await admin('changes', edit(hidden, 1, { owner: id }), 400)
    await dev('changes', {
      ...edit(first, 1, { priority: 0 }), targets: [{ id: first, rev: 1 }, { id: hidden, rev: 1 }],
    }, 404)
    const edits = await Promise.all([admin, peer].map((call, priority) =>
      call('changes', edit(second, 1, { priority }), null)))
    assert.deepEqual(edits.sort(), [200, 409])
    await dev('changes', {
      ...edit(first, 1, { priority: 0 }), targets: [{ id: first, rev: 1 }, { id: second, rev: 1 }],
    }, 409)
    await Promise.all([admin, peer].map((call, i) =>
      call('changes', { kind: 'comment', targets: [{ id: first }], text: 'reply ' + i })))
    await dev('changes', { kind: 'watch', targets: [{ id: first }], watch: true })
    await dev('changes', { kind: 'seen' })
    const data = await dev('workspace')
    assert.deepEqual(data.issues.map((i) => i.id), [second, first])
    assert.deepEqual(data.projects.map((p) => p.id), [1])
    assert.ok(data.seen[id] > 0)
    const issue = data.issues[1]
    assert.equal(issue.rev, 1)
    const delta = await dev('sync?cursor=' + scoped.cursor)
    assert.equal(delta.type, 'delta')
    assert.deepEqual(delta.issues, data.issues)
    assert.deepEqual(delta.seen, data.seen)
    assert.equal(issue.priority, 2)
    assert.deepEqual(issue.tags, [2, 2, 0])
    assert.deepEqual(issue.followers, [member, id])
    assert.deepEqual(issue.history.slice(1).map((h) => h.text).sort(), ['reply 0', 'reply 1'])
    assert.equal(existsSync(filename), false)
    assert.equal((await fetch(a.url + '/api/workspace')).status, 401)
    assert.equal((await fetch(b.url + '/api/workspace')).status, 401)

    const path = 'issues/' + first + '/attachments'
    const denied = 'issues/' + hidden + '/attachments'
    await dev(denied, undefined, 404)
    await dev(denied, Buffer.from('log'), 404)
    const file = await admin(path, Buffer.from('log'), 201)
    const afterFile = await dev('sync?cursor=' + delta.cursor)
    assert.equal(afterFile.type, 'delta')
    assert.equal(afterFile.issues.length, 1)
    assert.match(afterFile.issues[0].history.at(-1).action, /上传/)
    const item = path + '/' + file.id
    assert.equal((await dev(path)).attachments[0].canDelete, false)
    assert.equal(await dev(item), 'log')
    await dev(item, undefined, 403, 'DELETE')
    await peer(item, undefined, 204, 'DELETE')
    await dev(item, undefined, 404)
    await dev('changes', edit(first, 1, { state: 1 }), 403)
    await admin('changes', edit(first, 1, { state: 1, owners: [member, id] }))
    const latest = (await admin('workspace')).issues.find((i) => i.id === first)
    assert.equal(latest.owner, member)
    assert.deepEqual(latest.owners, [member, id])
    assert.deepEqual(latest.history.at(-1).assignedIds, [member, id])
    assert.equal(latest.history.length, 6)
    assert.equal(latest.history.at(-1).fromState, 0)
    const remove = { ...invite, projects: [], id }
    await admin('admin/member', remove, 409)
    await admin('changes', edit(first, 2, { owner: member }))
    await admin('admin/member', remove)
    await dev('workspace', undefined, 401)
    await dev('auth/login', reg)
    assert.deepEqual((await dev('workspace')).issues, [])
    assert.equal((await dev('sync?cursor=' + afterFile.cursor)).type, 'reset')
    await admin('auth/password', { oldPassword: password, password: password + '!' })
    await peer('workspace', undefined, 401)
    await peer('auth/login', setup, 401)
    await admin('auth/logout', {})
    await admin('workspace', undefined, 401)
  } finally {
    await b?.close()
    await a.close()
  }
})
