import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startService } from '../../api/service.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

// Chromium JPEG from the attachment tests, padded with legal APP segments to exceed 128 KiB.
const tiny = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z', 'base64')
const segment = Buffer.concat([Buffer.from([255, 225, 255, 255]), Buffer.alloc(65533)])
const jpeg = Buffer.concat([tiny.subarray(0, 2), segment, segment, tiny.subarray(2)])
const image = jpeg.toString('base64')
const role = '开发工程师'

function client(app) {
  const headers = { 'Content-Type': 'application/json' }
  async function request(path, data, status = 200, method = data ? 'POST' : 'GET') {
    const res = await fetch(app.url + '/team/api/' + path, { method, headers, body: data && JSON.stringify(data) })
    assert.equal(res.status, status, method + ' ' + path + ' ' + (res.ok ? '' : await res.clone().text()))
    if (res.headers.has('set-cookie')) headers.cookie = res.headers.get('set-cookie').split(';')[0]
    if (res.headers.get('content-type') === 'image/jpeg') {
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
      return Buffer.from(await res.arrayBuffer())
    }
    return res.json()
  }
  async function register(name, admin, project) {
    const invite = admin && await admin.request('admin/invites', { role, project })
    const { member } = await request('auth/register', {
      name, login: name, password: 'moments-test-password', project: '甲', code: invite?.code,
    })
    headers['X-Sib-Actor'] = String(member)
    return member
  }
  const call = (path = '', ...args) => request('moments' + path, ...args)
  return { call, request, register }
}

async function exercise(teamPostgresUrl) {
  const app = await startService({ filename: ':memory:', port: 0, teamPostgresUrl })
  try {
    await scenarios(app)
  } finally {
    await app.close()
  }
}

async function scenarios(app) {
  const admin = client(app), alice = client(app), bob = client(app), other = client(app)
  const { call: a } = alice, { call: b } = bob
  await a('', undefined, 401)
  await a('', { visibility: 'team', text: '未登录' }, 401)
  const owner = await admin.register('admin')
  await admin.request('changes', { kind: 'project', name: '乙' })
  const author = await alice.register('alice', admin, 1)
  const reader = await bob.register('bobby', admin, 1)
  await other.register('carol', admin, 2)

  const publish = { visibility: 'team', text: '  今天 100%_完成！  ', images: [image] }
  await a('', { ...publish, actor: owner }, 409)
  await a('', { ...publish, visibility: 'any' }, 400)
  await a('', { visibility: 'team', text: ' ' }, 400)
  await a('', { ...publish, text: 'a'.repeat(2001) }, 400)
  await a('', { ...publish, images: [image, 'AAAA'] }, 400)
  await a('', { ...publish, images: Array(10).fill(image) }, 400)
  await a('', { ...publish, images: ['A'.repeat(1048577)] }, 400)
  await a('?limit=0', undefined, 400)
  await a('?before=bad', undefined, 400)
  await a('/notifications/read', { id: { toString: 1 } }, 400)
  assert.deepEqual((await a()).items, [])

  const post = await a('', publish)
  const path = '/' + post.id
  assert.equal(post.text, publish.text.trim())
  assert.equal(post.author, author)
  assert.equal(post.images, 1)
  assert.deepEqual(await b(path), post)
  assert.deepEqual(await b(path + '/images/0'), jpeg)
  await b(path + '/images/1', undefined, 404)
  await other.call(path, undefined, 404)
  await other.call(path + '/images/0', undefined, 404)
  await other.call(path + '/like', { liked: true }, 404)
  assert.deepEqual((await other.call()).items, [])
  await b(path + '/visibility', { visibility: 'private' }, 403)
  await b(path, undefined, 403, 'DELETE')

  const second = await a('', { visibility: 'private', images: [image] })
  await admin.call('/' + second.id, undefined, 404)
  assert.deepEqual((await b()).items, [post])
  const first = await a('?limit=1')
  assert.equal(first.more, true)
  assert.deepEqual(first.items, [second])
  assert.deepEqual((await a('?limit=1&before=' + second.id)).items, [post])
  assert.deepEqual((await a('?q=%25_&author=' + author)).items, [post])
  assert.deepEqual((await a('?author=' + reader)).items, [])
  assert.deepEqual((await b('?interacted=1')).items, [])
  await Promise.all([b(path + '/like', { liked: true }), b(path + '/like', { liked: true })])
  assert.deepEqual((await b('?interacted=1')).items[0].likes, [reader])
  assert.equal((await a()).unread, 1)
  await b(path + '/like', { liked: false })
  assert.equal((await a()).unread, 0)
  await b(path + '/comments', { text: '  ' }, 400)
  await b(path + '/comments', { text: 'a'.repeat(501) }, 400)
  const comment = (await b(path + '/comments', { text: '进度不错' })).comments[0]
  await a(path + '/comments/' + comment.id, undefined, 404, 'DELETE')
  const reply = (await a(path + '/comments', { text: '谢谢', replyTo: comment.id })).comments[1]
  assert.equal(reply.replyTo, comment.id)
  const notification = (await b('/notifications?limit=1')).items[0]
  assert.deepEqual(notification, { id: reply.id, actor: author, created: reply.created, post: post.id,
    kind: 'reply', text: reply.text, excerpt: post.text, seen: false })
  await a(path + '/visibility', { visibility: 'private' })
  assert.deepEqual(await b('/notifications'), { items: [], more: false, unread: 0 })
  await b(path + '/images/0', undefined, 404)
  await a(path + '/visibility', { visibility: 'team' })
  await b('/notifications/read', { through: notification.id })
  assert.equal((await b('/notifications')).items[0].seen, true)
  assert.equal((await b()).unread, 0)
  await b(path + '/comments/' + comment.id, undefined, 200, 'DELETE')
  assert.equal((await a(path)).comments[0].replyTo, undefined)
  assert.equal((await a()).unread, 0)
  await a(path, undefined, 200, 'DELETE')
  await b(path, undefined, 404)
  await b(path + '/images/0', undefined, 404)
  assert.deepEqual((await b('/notifications')).items, [])

  // An administrator's post is shared across projects; interactions must not bridge their directories.
  const shared = '/' + (await admin.call('', { visibility: 'team', text: '新版本' })).id
  await b(shared + '/like', { liked: true })
  const target = (await b(shared + '/comments', { text: '正好' })).comments[0]
  assert.deepEqual((await other.call(shared)).likes, [])
  assert.deepEqual((await other.call(shared)).comments, [])
  await other.call(shared + '/comments', { text: '不可回复', replyTo: target.id }, 404)
  const messages = await admin.call('/notifications?limit=1')
  assert.equal(messages.more, true)
  assert.equal(messages.unread, 2)
  const older = await admin.call('/notifications?before=' + messages.items[0].id)
  assert.equal(older.items[0].kind, 'like')
  const latest = messages.items[0].id
  await admin.call('/notifications/read', { through: latest, id: latest }, 400)
  await admin.call('/notifications/read', {}, 400)
  await b('/notifications/read', { id: latest })
  assert.equal((await admin.call('/notifications')).unread, 2)
  await admin.call('/notifications/read', { id: latest })
  const partlyRead = await admin.call('/notifications')
  assert.equal(partlyRead.unread, 1)
  assert.deepEqual(partlyRead.items.map(item => item.seen), [true, false])
  await admin.call('/notifications/read', { through: older.items[0].id })
  assert.equal((await admin.call('/notifications')).unread, 0)
  const restricted = '/' + (await a('', publish)).id
  await b(restricted + '/like', { liked: true })
  await admin.request('admin/member', { id: reader, role, projects: [2] })
  await b(restricted, undefined, 404)
  await b(restricted + '/images/0', undefined, 404)
  assert.deepEqual((await a(restricted)).likes, [])
  assert.deepEqual((await a('/notifications')).items, [])
}

test('moments: privacy, uploads, pagination, interactions and notices (SQLite)', () => exercise())
test('moments: privacy, uploads, pagination, interactions and notices (PostgreSQL)', isolated, async t =>
  exercise((await temporaryCluster(t)).url))

test('moments: SQLite migration transfers media, comments, notices and read state', isolated, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sib-moments-'))
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }))
  const filename = join(directory, 'team.sqlite')
  const app = await startService({ filename, port: 0 })
  try {
    const admin = client(app), alice = client(app)
    await admin.register('admin')
    await alice.register('alice', admin, 1)
    const post = await admin.call('', { visibility: 'team', images: [image] })
    const comment = (await alice.call('/' + post.id + '/comments', { text: '很赞' })).comments[0]
    await admin.call('/notifications/read', { through: comment.id })
  } finally {
    await app.close()
  }
  const { url } = await temporaryCluster(t)
  const source = { filename: filename + '.team', url }
  const counts = await migrateTeam({ ...source, importing: true })
  for (const table of ['moments', 'moment_images', 'moment_activity', 'moment_inbox']) assert.equal(counts[table], 1)
  assert.deepEqual(await migrateTeam(source), counts)
})
