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

async function exercise(teamPostgresUrl, run = scenarios) {
  const app = await startService({ filename: ':memory:', port: 0, teamPostgresUrl })
  try {
    await run(app)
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
  const photos = '/photos?author=' + author
  await b('/photos', undefined, 400)
  await b('/photos?author=0', undefined, 400)
  assert.deepEqual(await other.call(photos), [])
  assert.deepEqual(await b(photos), [{ id: post.id, position: 0 }])
  const album = await a('', { visibility: 'team', images: [image, image, image, image] })
  const newAlbum = await a('', { visibility: 'team', images: [image, image] })
  const textOnly = await a('', { visibility: 'team', text: '纯文字' })
  assert.deepEqual(await b(photos), [
    { id: newAlbum.id, position: 0 }, { id: newAlbum.id, position: 1 },
    { id: album.id, position: 0 }, { id: album.id, position: 1 },
  ])
  for (const item of [album, newAlbum, textOnly]) await a('/' + item.id, undefined, 200, 'DELETE')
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
  const profile = 'chat/1/contacts/' + reader + '/profile'
  const settings = { remark: '', phone: '', blocked: false, muted: false, hideTheirs: false, hideMine: false, chatOnly: false }
  const reverse = '/' + (await b('', { visibility: 'team', text: '反向可见性' })).id
  await alice.request(profile, { ...settings, rev: 0, hideMine: true })
  assert.deepEqual(await b(photos), [])
  await a(reverse)
  await b(path, undefined, 404)
  await b(path + '/images/0', undefined, 404)
  await b(path + '/like', { liked: true }, 404)
  await b(path + '/comments', { text: '不可回复' }, 404)
  assert.deepEqual((await b('?author=' + author + '&q=今天')).items, [])
  assert.deepEqual(await b('/notifications'), { items: [], more: false, unread: 0 })
  await admin.call(path)
  await alice.request(profile, { ...settings, rev: 1, hideTheirs: true })
  await a(reverse, undefined, 404)
  await b(path)
  assert.deepEqual((await a(path)).comments.map(c => c.id), [reply.id])
  await alice.request(profile, { ...settings, rev: 2, chatOnly: true })
  assert.deepEqual(await b(photos), [])
  await a(reverse, undefined, 404)
  await b(path, undefined, 404)
  await alice.request(profile, { ...settings, rev: 3 })
  await a(reverse)
  await b(path)
  await b(reverse, undefined, 200, 'DELETE')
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

async function friendshipScenarios(t, teamPostgresUrl) {
  const app = await startService({ filename: ':memory:', port: 0, teamPostgresUrl })
  t.after(() => app.close())
  const admin = client(app), alice = client(app), bob = client(app), carol = client(app), peer = client(app)
  const owner = await admin.register('admin')
  await admin.request('changes', { kind: 'project', name: '乙' })
  const author = await alice.register('alice', admin, 1)
  const reader = await bob.register('bobby', admin, 1)
  const outsider = await carol.register('carol', admin, 2)
  const colleague = await peer.register('derek', admin, 1)
  const { call: a } = alice, { call: b } = bob
  const route = 'chat/1/friends'
  const request = { member: reader, kind: 'request' }
  const custom = { visibility: 'custom', text: '好友可见', friends: [reader], images: [image] }
  const empty = await a('', { text: '没有部门' })
  assert.equal(empty.visibility, 'default')
  assert.equal(empty.root, 0)
  await admin.call('/' + empty.id, undefined, 404)
  await alice.request(route, { ...request, member: author }, 400)
  await alice.request(route, { ...request, member: outsider }, 400)
  await a('', { ...custom, friends: [] }, 400)
  await a('', { ...custom, friends: [reader, reader] }, 400)
  await a('', custom, 409)
  const [outgoing] = await alice.request(route, request)
  assert.equal(outgoing.state, 'outgoing')
  const { token } = outgoing
  assert.deepEqual((await bob.request('chat/1')).friends, [{ member: author, token, state: 'incoming' }])
  assert.deepEqual((await admin.request('chat/1')).friends, [])
  await alice.request(route, request, 409)
  await alice.request(route, { member: reader, token, kind: 'accept' }, 409)
  await bob.request(route, { member: author, token, kind: 'cancel' }, 409)
  await bob.request(route, { member: author, token, kind: 'decline' })
  const [retry] = await alice.request(route, request)
  await bob.request(route, { member: author, token, kind: 'accept' }, 409)
  await alice.request(route, { ...retry, kind: 'cancel' })
  const [pending] = await alice.request(route, request)
  await a('', custom, 409)

  let rev = 0
  const change = async fields => {
    const data = await admin.request('admin/departments', { rev, actor: owner, ...fields })
    rev = data.rev
    return data.id
  }
  const create = (name, parentId) => change({ action: 'create', name, parentId })
  const assign = (id, member, version = 0) => change({ action: 'assign', id, members: [{ id: member, rev: version }] })
  const top = await create('总部')
  const root = await create('研发中心', top)
  const parent = await create('平台部', root)
  const leaf = await create('客户端组', parent)
  const sibling = await create('质量部', root)
  const external = await create('市场部', top)
  await assign(leaf, author)
  await assign(sibling, colleague)
  await assign(external, reader)
  await assign(top, owner)
  await assign(leaf, outsider)
  const directory = await a('/audience')
  assert.equal(directory.root, root)
  assert.equal(directory.assignments[outsider], undefined)
  assert.deepEqual(directory.friends, [])
  await a('', { text: '过期范围', visibility: 'default', root: top }, 409)
  const path = '/' + (await a('', { text: '部门动态', images: [image] })).id
  await peer.call(path)
  const fields = { position: '工程师', department: '客户端组', email: '', phone: '', bio: '' }
  await bob.request('auth/profile', { actor: reader, id: reader, rev: 1, fields }, 403)
  await bob.request('auth/profile', { actor: reader, id: reader, rev: 1, fields: { ...fields, department: '市场部' } })
  await b(path, undefined, 404)
  await admin.call(path, undefined, 404)
  await carol.call(path, undefined, 404)
  await bob.request(route, { member: author, token: pending.token, kind: 'accept' })
  assert.deepEqual((await a('/audience')).friends, [reader])
  await b(path)
  const selected = '/' + (await a('', { ...custom, departments: [sibling] })).id
  assert.deepEqual((await a(selected)).departments, [sibling])
  assert.deepEqual((await a(selected)).friends, [reader])
  assert.equal((await b(selected)).friends, undefined)
  assert.equal((await peer.call(selected)).departments, undefined)
  await admin.call(selected, undefined, 404)
  const [comment] = (await b(selected + '/comments', { text: '评论' })).comments
  await a(selected + '/comments', { text: '回复', replyTo: comment.id })
  assert.equal((await b('/notifications')).unread, 1)
  await alice.request(route, { ...pending, kind: 'remove' })
  await b(path, undefined, 404)
  await b(selected + '/images/0', undefined, 404)
  await b(selected + '/like', { liked: true }, 404)
  assert.deepEqual((await b('?q=好友可见')).items, [])
  assert.deepEqual(await b('/notifications'), { items: [], more: false, unread: 0 })
  await peer.call(selected)
  await assign(external, colleague, 1)
  await peer.call(path, undefined, 404)
  await peer.call(selected, undefined, 404)
  await a(selected + '/visibility', { visibility: 'custom', departments: [external] })
  await b(selected)
  await peer.call(selected)
  await a(selected + '/visibility', { visibility: 'private' })
  await b(selected, undefined, 404)
}

test('moments: friendship lifecycle, two-level department scope and revocation (SQLite)', t => friendshipScenarios(t))
test('moments: friendship lifecycle, two-level department scope and revocation (PostgreSQL)', isolated, async t =>
  friendshipScenarios(t, (await temporaryCluster(t)).url))

async function groupScenarios(app) {
  const admin = client(app), alice = client(app), bob = client(app), carol = client(app)
  const owner = await admin.register('admin')
  await admin.request('changes', { kind: 'project', name: '乙' })
  await alice.register('alice', admin, 1)
  const reader = await bob.register('bobby', admin, 1)
  const other = await carol.register('carol', admin, 2)
  const { call: a } = alice, { call: b } = bob
  const contacts = 'chat/1/contacts'
  const save = { kind: 'save', name: '评审组', members: [reader], rev: 0 }
  const [first] = (await alice.request(contacts, save)).groups
  const [second] = (await admin.request('chat/2/contacts', { ...save, members: [other] })).groups
  const [third] = (await admin.request(contacts, save)).groups
  const directory = await a('/audience')
  assert.deepEqual(directory.groups, [{ project: 1, ...first }])
  assert.equal(directory.last, undefined)
  assert.deepEqual((await admin.call('/audience')).groups, [{ project: 1, ...third }, { project: 2, ...second }])
  const draft = { text: '指定分组', visibility: 'custom', groups: [first.id], images: [image] }
  await a('', { ...draft, groups: [third.id] }, 409)
  await a('', { ...draft, groups: [first.id, first.id] }, 400)
  await a('', { ...draft, visibility: 'team' }, 400)
  const post = await a('', draft)
  const path = '/' + post.id
  assert.deepEqual((await a(path)).groups, [first.id])
  assert.equal((await b(path)).groups, undefined)
  assert.equal((await b()).items[0].visibility, 'custom')
  assert.deepEqual(await b(path + '/images/0'), jpeg)
  assert.deepEqual((await admin.call()).items, [])
  await admin.call(path, undefined, 404)
  await admin.call(path + '/images/0', undefined, 404)
  await admin.call(path + '/like', { liked: true }, 404)
  const [comment] = (await b(path + '/comments', { text: '收到' })).comments
  await a(path + '/comments', { text: '谢谢', replyTo: comment.id })
  assert.equal((await b('/notifications')).unread, 1)
  const last = { visibility: 'custom', friends: [], departments: [], groups: [first.id] }
  assert.deepEqual((await a('/audience')).last, last)
  assert.equal((await b('/audience')).last, undefined)
  await alice.request(contacts, { ...save, id: first.id, rev: 1, members: [owner] })
  await admin.call(path, undefined, 404)
  await b(path)
  await a(path + '/visibility', { visibility: 'private' })
  await b(path, undefined, 404)
  assert.deepEqual(await b('/notifications'), { items: [], unread: 0, more: false })
  await a(path + '/visibility', { visibility: 'custom', groups: [first.id] })
  await admin.call(path)
  await b(path, undefined, 404)
  await a(path, undefined, 200, 'DELETE')
  await alice.request(contacts, { kind: 'delete', id: first.id, rev: 2 })
  await a('', draft, 409)
  assert.deepEqual((await a('/audience')).last, last)
  await a('', { text: '只给自己', visibility: 'private' })
  assert.deepEqual((await a('/audience')).last, { visibility: 'private' })
  await a('', { text: '团队动态', visibility: 'team' })
  assert.deepEqual((await a('/audience')).last, { visibility: 'team' })
  const both = await admin.call('', { ...draft, groups: [third.id, second.id] })
  await b('/' + both.id)
  await carol.call('/' + both.id)
  await a('/' + both.id, undefined, 404)
  await admin.request('admin/member', { id: reader, role, projects: [2] })
  const updated = (await admin.call('/audience')).groups
  assert.deepEqual(updated[0].members, [])
  await admin.call('', { ...draft, groups: [third.id] }, 409)
}

test('moments: contact groups and last published scope (SQLite)', () => exercise(undefined, groupScenarios))
test('moments: contact groups and last published scope (PostgreSQL)', isolated, async t =>
  exercise((await temporaryCluster(t)).url, groupScenarios))

async function historyScenarios(t, app) {
  const admin = client(app), alice = client(app)
  const { call: a } = alice, { call: b } = admin
  const setting = '/history-limit'
  await a(setting, undefined, 401)
  const reader = await admin.register('admin')
  const author = await alice.register('alice', admin, 1)
  assert.deepEqual(await a(setting), { visibleDays: 0 })
  await a(setting, { actor: reader, visibleDays: 3 }, 409)
  for (const visibleDays of [null, '3', -1, 7, 180.1]) await a(setting, { visibleDays }, 400)

  const now = Date.now(), day = 86400000
  let time = now
  t.mock.method(Date, 'now', () => time)
  const create = async (age, text, images = []) => {
    time = now - age
    return (await a('', { text, visibility: 'team', images })).id
  }
  const recent = await create(3 * day, '三天')
  const month = await create(30 * day, '三十天', [image])
  const half = await create(180 * day, '半年')
  const old = await create(180 * day + 1, '更早')
  time = now
  const path = '/' + month
  const comment = (await b(path + '/comments', { text: '留言' })).comments[0]
  const reply = (await a(path + '/comments', { text: '回复', replyTo: comment.id })).comments[1]
  const ids = async (call, query = '') => (await call(query)).items.map(item => item.id)
  assert.deepEqual(await ids(b), [old, half, month, recent])
  await a(setting, { visibleDays: 3 })
  assert.deepEqual(await a(setting), { visibleDays: 3 })
  assert.deepEqual(await b(setting), { visibleDays: 0 })
  assert.deepEqual(await ids(a), [old, half, month, recent])
  assert.deepEqual(await a(path + '/images/0'), jpeg)
  const page = await b('?author=' + author + '&limit=1')
  assert.deepEqual(page.items.map(item => item.id), [recent])
  assert.equal(page.more, false)
  assert.equal(page.unread, 0)
  assert.deepEqual(await b('/photos?author=' + author), [])
  assert.deepEqual(await ids(b, '?interacted=1'), [])
  assert.deepEqual(await ids(b, '?q=三十天'), [])
  await b(path, undefined, 404)
  await b(path + '/images/0', undefined, 404)
  await b(path + '/like', { liked: true }, 404)
  await b(path + '/comments', { text: '不可见' }, 404)
  assert.deepEqual(await b('/notifications'), { items: [], more: false, unread: 0 })
  await b('/notifications/read', { through: reply.id })

  time++
  assert.deepEqual(await ids(b), [])
  time = now
  await a(setting, { visibleDays: 30 })
  assert.deepEqual(await b('/photos?author=' + author), [{ id: month, position: 0 }])
  assert.deepEqual(await ids(b), [month, recent])
  assert.equal((await b('/notifications')).unread, 1)
  assert.deepEqual(await b(path + '/images/0'), jpeg)
  await a(setting, { visibleDays: 180 })
  assert.deepEqual(await ids(b), [half, month, recent])
  await a('/' + half + '/visibility', { visibility: 'private' })
  await a(setting, { visibleDays: 0 })
  assert.deepEqual(await ids(b), [old, month, recent])
}

test('moments: rolling history limits apply to other readers only (SQLite)', t =>
  exercise(undefined, app => historyScenarios(t, app)))
test('moments: rolling history limits apply to other readers only (PostgreSQL)', isolated, async t =>
  exercise((await temporaryCluster(t)).url, app => historyScenarios(t, app)))

test('moments: SQLite migration transfers media, comments, notices and read state', isolated, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sib-moments-'))
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }))
  const filename = join(directory, 'team.sqlite')
  const app = await startService({ filename, port: 0 })
  try {
    const admin = client(app), alice = client(app)
    const owner = await admin.register('admin')
    const member = await alice.register('alice', admin, 1)
    const [link] = await admin.request('chat/1/friends', { member, kind: 'request' })
    await alice.request('chat/1/friends', { member: owner, token: link.token, kind: 'accept' })
    const book = await admin.request('chat/1/contacts', { rev: 0, kind: 'save', name: '评审组', members: [member] })
    const post = await admin.call('', { visibility: 'custom', groups: [book.groups[0].id], friends: [member], images: [image] })
    await admin.call('/history-limit', { visibleDays: 30 })
    const comment = (await alice.call('/' + post.id + '/comments', { text: '很赞' })).comments[0]
    await admin.call('/notifications/read', { through: comment.id })
  } finally {
    await app.close()
  }
  const { url } = await temporaryCluster(t)
  const source = { filename: filename + '.team', url }
  const counts = await migrateTeam({ ...source, importing: true })
  assert.equal(counts.chat_friends, 1)
  assert.equal(counts.moment_audience, 1)
  assert.equal(counts.moment_history_limits, 1)
  assert.equal(counts.moment_group_readers, 1)
  assert.equal(counts.moment_preferences, 1)
  for (const table of ['moments', 'moment_images', 'moment_activity', 'moment_inbox']) assert.equal(counts[table], 1)
  assert.deepEqual(await migrateTeam(source), counts)
})
