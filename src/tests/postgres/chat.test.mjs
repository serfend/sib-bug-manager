import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startService } from '../../api/service.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { png } from '../fixtures/attachment-png.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const root = 'chat/1'
const project = root + '/project'
const password = 'chat-test-Password-42'

function client(app, headers = {}) {
  async function call(path, body, status = 200) {
    const file = body instanceof FormData
    const res = await fetch(app.url + '/team/api/' + path, {
      headers: { ...headers, ...(body && !file && { 'content-type': 'application/json' }) },
      method: body ? 'POST' : 'GET', body: file ? body : JSON.stringify(body),
    })
    if (res.status !== status) assert.fail(path + ' expected ' + status + ', got ' + res.status + ': ' + await res.text())
    if (res.headers.get('set-cookie')) headers.cookie = res.headers.get('set-cookie').split(';')[0]
    if (!res.headers.get('content-type')?.includes('application/json')) return res
    const value = await res.json()
    if (path === 'auth/register') headers['X-Sib-Actor'] = String(value.member)
    return value
  }
  async function register(login, admin, role = '开发工程师') {
    const invite = admin && await admin.call('admin/invites', { role, project: 1 })
    return (await call('auth/register', { login, name: login, project: '聊天项目', password, code: invite?.code })).member
  }
  return { call, register, headers }
}

function form(clientId, fields) {
  const data = new FormData()
  data.set('clientId', clientId)
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}

async function exercise(t, teamPostgresUrl) {
  const app = await startService({ port: 0, filename: ':memory:', teamPostgresUrl })
  try {
    await checkAccess(t, app)
  } finally {
    await app.close()
  }
}

async function checkAccess(t, app) {
  const admin = client(app), developer = client(app), tester = client(app), viewer = client(app)
  await admin.call(root, undefined, 401)
  const owner = await admin.register('owner')
  const dev = await developer.register('developer', admin)
  const qa = await tester.register('tester', admin, '测试工程师')
  const observer = await viewer.register('viewer', admin, '观察员')
  await client(app, { cookie: admin.headers.cookie }).call(root, undefined, 409)
  await client(app, { ...admin.headers, 'X-Sib-Actor': String(dev) }).call(root, undefined, 409)
  const { rooms } = await admin.call(root)
  assert.deepEqual(rooms.map(r => r.id), ['project'])
  assert.equal(rooms[0].owner, owner)
  assert.deepEqual(rooms[0].members, [owner, dev, qa, observer])
  await viewer.call(root, { members: [dev] }, 403)
  await viewer.call(project + '/messages', form('bad', { text: 'blocked' }), 403)
  await viewer.call(project + '/messages', form('bad', { file: new File(['x'], 'demo.png') }), 403)
  await admin.call(root, { members: [owner] }, 400)
  await admin.call(root, { members: [dev, qa] }, 400)
  await admin.call(root, { members: [999999] }, 400)
  await admin.call(root, { members: [dev], name: 'x'.repeat(41) }, 400)
  await admin.call(project + '/messages', form('bad', { text: ' ' }), 400)
  await admin.call(project + '/messages', form('bad', { text: 'x'.repeat(4001) }), 400)
  await admin.call(project + '/messages', form('bad', { file: new File(['x'], 'demo.html') }), 415)
  await admin.call(project + '/messages', form('bad', { file: new File(['x'], 'demo.png') }), 400)
  const [a, b] = await Promise.all([developer.call(root, { members: [qa] }), tester.call(root, { members: [dev] })])
  assert.equal(a.kind, 'direct')
  assert.equal(a.owner, undefined)
  assert.equal(a.id, b.id)
  const privateRoom = root + '/' + a.id
  const messages = privateRoom + '/messages'
  const text = 'private-测试 100%_DONE'
  const send = () => developer.call(messages, form('retry', { text, file: new File([png], '截屏.png') }))
  const [first, same] = await Promise.all([send(), send()])
  assert.deepEqual(first, same)
  assert.equal(first.sender, dev)
  assert.equal(first.file.type, 'image/png')
  const file = privateRoom + '/files/' + first.id
  const download = await tester.call(file)
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png)
  assert.deepEqual((await tester.call(messages + '?q=%25_done')).messages, [first])
  assert.deepEqual((await tester.call(messages + '?q=%25xx')).messages, [])
  const listed = async () => (await tester.call(root)).rooms.find(r => r.id === a.id)
  assert.equal((await listed()).unread, 1)
  assert.deepEqual((await listed()).last, first)
  assert.equal((await admin.call(root)).rooms.length, 1)
  await admin.call(messages, undefined, 404)
  await admin.call(file, undefined, 404)
  await admin.call(privateRoom + '/members', { members: [observer] }, 404)
  await admin.call(privateRoom + '/read', { id: first.id }, 404)
  await tester.call(privateRoom + '/recall', { id: first.id }, 403)
  await tester.call(project + '/messages', form('quote', { text, replyTo: first.id }), 404)
  await tester.call(project + '/files/' + first.id, undefined, 404)
  await tester.call(project + '/read', { id: first.id }, 404)
  const reply = await tester.call(messages, form('reply', { text: '已确认', replyTo: first.id }))
  assert.deepEqual(reply.reply, { id: first.id, sender: dev, text })
  await tester.call(privateRoom + '/read', { id: reply.id })
  await tester.call(privateRoom + '/read', { id: first.id })
  assert.equal((await listed()).read[qa], reply.id)
  assert.equal((await listed()).unread, 0)
  await developer.call(privateRoom + '/recall', { id: first.id })
  const history = await tester.call(messages)
  assert.ok(history.messages[0].recalled && history.messages[1].reply.recalled)
  assert.equal(JSON.stringify(history).includes('private-'), false)
  assert.equal((await listed()).last.reply.recalled, true)
  assert.equal((await send()).recalled, true)
  assert.equal((await tester.call(messages + '?q=private')).messages.length, 0)
  assert.deepEqual((await tester.call(messages + '?sender=' + dev)).messages, [])
  await tester.call(file, undefined, 404)
  await tester.call(messages, form('quote', { text, replyTo: first.id }), 404)
  const layout = '  开始\n\n\u{1f44d}完成\t  \n'
  const inline = (offsets) => {
    const body = form('inline', { text: layout, file: new File(['log'], '排查.log') })
    offsets.forEach((offset, i) => {
      body.append('image', new File([png], '截图-' + i + '.png'))
      body.append('offset', offset)
    })
    return body
  }
  for (const invalid of [[-1], [layout.length + 1], [7], [4, 1], Array(10).fill(0)]) {
    await developer.call(messages, inline(invalid), 400)
  }
  await developer.call(messages, form('bad', { image: new File([png], 'x.png') }), 400)
  await developer.call(messages, form('bad', { image: new File([png], 'x.log'), offset: 0 }), 415)
  const offsets = [0, 6, 6, 8, layout.length]
  const mixed = await developer.call(messages, inline(offsets))
  assert.equal(mixed.text, layout)
  assert.deepEqual(mixed.images, offsets.map((offset, i) => ({
    offset, name: '截图-' + i + '.png', type: 'image/png', size: png.length, width: 3, height: 2, position: i + 1,
  })))
  assert.deepEqual(await developer.call(messages, inline(offsets)), mixed)
  assert.deepEqual((await listed()).last, mixed)
  assert.deepEqual((await tester.call(messages + '?q=-2.png')).messages, [mixed])
  const pathToFile = privateRoom + '/files/' + mixed.id
  assert.equal(await (await tester.call(pathToFile)).text(), 'log')
  assert.deepEqual(Buffer.from(await (await tester.call(pathToFile + '/2')).arrayBuffer()), png)
  await tester.call(pathToFile + '/6', undefined, 404)
  await tester.call(project + '/files/' + mixed.id + '/1', undefined, 404)
  await admin.call(pathToFile + '/1', undefined, 404)
  const quoted = await tester.call(messages, form('mixed-reply', { text: '收到', replyTo: mixed.id }))
  assert.equal(quoted.reply.text, '[图片]  开始\n\n[图片][图片]\u{1f44d}[图片]完成\t  \n[图片]')
  await developer.call(privateRoom + '/recall', { id: mixed.id })
  await tester.call(pathToFile + '/2', undefined, 404)
  assert.ok(!(await developer.call(messages, inline(offsets))).images)
  assert.ok((await listed()).last.reply.recalled)
  for (const page of ['https://example.com', '系统管理', '不存在']) {
    await developer.call(messages, form('invalid-share', { page }), 400)
  }
  const card = await tester.call(messages, form('page', { page: '测试计划' }))
  assert.equal(card.page, '测试计划')
  const report = form('report', { text: '**日志**：见图', markdown: true, page: '项目概览', replyTo: card.id })
  for (const [offset, item] of [[7, new File(['trace'], 'trace.log')], [7, new File([png], 'issue.png')],
    [9, new File(['report'], 'report.md')]]) {
    report.append('attachment', item)
    report.append('offset', offset)
  }
  const rich = await developer.call(messages, report)
  assert.equal(rich.markdown, true)
  assert.equal(rich.page, '项目概览')
  assert.equal(rich.reply.text, '[界面] 测试计划')
  assert.deepEqual(rich.files.map(({ position, offset }) => [position, offset]), [[1, 7], [3, 9]])
  assert.equal(rich.images[0].position, 2)
  assert.deepEqual((await tester.call(messages + '?q=report.md')).messages, [rich])
  assert.deepEqual((await tester.call(messages + '?q=' + encodeURIComponent('项目概览'))).messages, [rich])
  const url = privateRoom + '/files/' + rich.id + '/3'
  assert.equal(await (await tester.call(url)).text(), 'report')
  await admin.call(url, undefined, 404)
  const summary = await tester.call(messages, form('summary', { text: '确认', replyTo: rich.id }))
  assert.equal(summary.reply.text, '[界面] 项目概览 **日志**：[文件] trace.log[图片]见图[文件] report.md')
  await developer.call(privateRoom + '/recall', { id: rich.id })
  await tester.call(url, undefined, 404)
  assert.ok((await listed()).last.reply.recalled)
  const group = await developer.call(root, { members: [owner, qa], name: '  验证群  ', owner })
  assert.equal(group.name, '验证群')
  assert.equal(group.owner, dev)
  const path = root + '/' + group.id
  await viewer.call(path + '/messages', undefined, 404)
  await viewer.call(path + '/messages?sender=' + dev, undefined, 404)
  const { result: issue } = await admin.call('changes', { kind: 'create', project: 1, fields: { title: '登录异常' } })
  const linked = await developer.call(path + '/messages', form('defect', { issue }))
  assert.equal(linked.issue, issue)
  assert.deepEqual((await tester.call(path + '/messages?q=sib-' + issue)).messages, [linked])
  const clock = t.mock.method(Date, 'now', () => linked.created + 120001)
  try {
    await developer.call(path + '/recall', { id: linked.id }, 403)
  } finally {
    clock.mock.restore()
  }
  const added = await admin.call(path + '/members', { members: [observer] })
  assert.equal(added.owner, dev)
  assert.deepEqual(added.members, [owner, dev, qa, observer])
  assert.deepEqual((await viewer.call(path + '/messages')).messages, [linked])
  const filter = path + '/messages?sender=' + dev
  const note = await tester.call(path + '/messages', form('note', { text: 'SIB-' + issue }))
  const next = await developer.call(path + '/messages', form('update', { text: '已修复' }))
  assert.deepEqual((await viewer.call(filter)).messages, [linked, next])
  assert.deepEqual((await viewer.call(filter + '&before=' + note.id)).messages, [linked])
  assert.deepEqual((await viewer.call(filter + '&q=sib-' + issue)).messages, [linked])
  await viewer.call(filter + '&around=' + linked.id, undefined, 400)
  await viewer.call(path + '/messages?sender=0', undefined, 400)
  await viewer.call(path + '/messages?sender=2147483648', undefined, 400)
  await viewer.call(path + '/read', { id: linked.id })
  const { result: other } = await admin.call('changes', { kind: 'project', name: '另一个项目' })
  await admin.call('chat/' + other + '/project/messages', form('wrong', { issue }), 404)
  await developer.call('chat/' + other, undefined, 404)
  await admin.call('admin/member', { id: qa, role: '测试工程师', projects: [other] })
  await tester.call(path + '/messages', undefined, 404)
  await tester.call(messages, undefined, 404)
  await developer.call(messages, undefined, 404)
  await admin.call('admin/user-status', { actor: owner, id: dev, disabled: true })
  assert.equal((await viewer.call(root)).rooms.find(r => r.id === group.id).owner, undefined)
  await developer.call(root, undefined, 401)
  await admin.call(root, { members: [dev] }, 400)
  for (const stream of ['business', 'operations']) {
    const logs = await admin.call('admin/logs?stream=' + stream)
    assert.equal(JSON.stringify(logs).includes('private-'), false)
  }
}

test('SQLite chat: membership, direct privacy, retry, read, recall, files and role changes', (t) => exercise(t))
test('PostgreSQL chat: same HTTP and access contract', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  await exercise(t, url)
})

async function stream(app, { headers }) {
  const response = await fetch(app.url + '/team/api/events', { headers, signal: AbortSignal.timeout(30000) })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  async function expect(frame) {
    while (!pending.includes('\n\n')) {
      const { value, done } = await reader.read()
      assert.equal(done, false)
      pending += value
    }
    const end = pending.indexOf('\n\n')
    assert.equal(pending.slice(0, end), frame)
    pending = pending.slice(end + 2)
  }
  await expect('data: sync')
  return { expect, close: () => reader.cancel() }
}

test('SQLite chat SSE: direct updates and recalls only reach participants and never carry message text', async () => {
  const app = await startService({ port: 0, filename: ':memory:' })
  try {
    const admin = client(app), developer = client(app), tester = client(app)
    await admin.register('owner')
    await developer.register('developer', admin)
    const qa = await tester.register('tester', admin)
    const room = await developer.call(root, { members: [qa] })
    const path = root + '/' + room.id
    const outsider = await stream(app, admin)
    const recipient = await stream(app, tester)
    const sender = await stream(app, developer)
    const send = () => developer.call(path + '/messages', form('private', { text: 'private text' }))
    const item = await send()
    await send()
    await developer.call(path + '/recall', { id: item.id })
    // A workspace update after the chat writes gives every stream a deterministic boundary.
    await admin.call('changes', { kind: 'seen' })
    await outsider.expect('data: sync')
    for (const participant of [sender, recipient]) {
      await participant.expect('event: chat\ndata: {"project":1}')
      await participant.expect('event: chat\ndata: {"project":1,"recalled":' + item.id + '}')
      await participant.expect('data: sync')
    }
    await Promise.all([sender.close(), recipient.close(), outsider.close()])
  } finally {
    await app.close()
  }
})

test('PostgreSQL chat SSE: peer instance gets only an opaque refresh and rechecks membership', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const config = { port: 0, filename: ':memory:', teamPostgresUrl: url }
  const local = await startService(config)
  let remote
  try {
    const admin = client(local), developer = client(local), tester = client(local)
    await admin.register('owner')
    await developer.register('developer', admin)
    const qa = await tester.register('tester', admin)
    const room = await developer.call(root, { members: [qa] })
    const path = root + '/' + room.id
    remote = await startService(config)
    const recipient = await stream(remote, tester)
    // The first chat write after HTTP startup must reach an already-open SSE client.
    const privateCall = client(remote, tester.headers).call
    const item = await developer.call(path + '/messages', form('across', { text: 'private cross-server test' }))
    await recipient.expect('event: chat\ndata: {}')
    assert.deepEqual((await privateCall(path + '/messages')).messages, [item])
    await client(remote, admin.headers).call(path + '/messages', undefined, 404)
    await developer.call(path + '/recall', { id: item.id })
    await recipient.expect('event: chat\ndata: {}')
    assert.equal((await privateCall(path + '/messages')).messages[0].recalled, true)
    await recipient.close()
  } finally {
    await remote?.close()
    await local.close()
  }
})

async function saved(t) {
  const temp = await mkdtemp(join(tmpdir(), 'sib-chat-'))
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 3 }))
  const filename = join(temp, 'test.sqlite')
  const app = await startService({ filename, port: 0 })
  try {
    const admin = client(app), creator = client(app)
    const owner = await admin.register('admin')
    const dev = await creator.register('developer', admin)
    const qa = await client(app).register('tester', admin)
    const group = await creator.call(root, { members: [owner, qa], name: '验证群' })
    const messages = project + '/messages'
    const items = []
    for (let i = 0; i < 56; i++) {
      const body = i ? { text: '列表 ' + i } : { file: new File(['记录'], '调试.log') }
      if (i === 27) Object.assign(body, { image: new File([png], '位置.png'), offset: 2 })
      if (i === 28) Object.assign(body, { page: '统计分析', markdown: true, attachment: new File(['abc'], 'abc.log'), offset: 3 })
      items.push(await admin.call(messages, form('msg-' + i, body)))
    }
    const page = await admin.call(messages)
    assert.equal(page.more, true)
    assert.deepEqual(page.messages, items.slice(-50))
    const earlier = await admin.call(messages + '?before=' + page.messages[0].id)
    assert.equal(earlier.more, false)
    assert.deepEqual(earlier.messages, items.slice(0, 6))
    const middle = await admin.call(messages + '?around=' + items[27].id)
    assert.ok(middle.more && middle.newer)
    assert.deepEqual(middle.messages, items.slice(2, 53))
    const later = await admin.call(messages + '?after=' + middle.messages.at(-1).id)
    assert.equal(later.newer, false)
    assert.deepEqual(later.messages, items.slice(53))
    await admin.call(project + '/read', { id: items.at(-1).id })
    return { filename, headers: admin.headers, items, group, dev }
  } finally {
    await app.close()
  }
}

test('SQLite chat: stable history pages, jump to context and restart with attachment', async (t) => {
  const { filename, headers, items, group, dev } = await saved(t)
  const app = await startService({ filename, port: 0 })
  try {
    const admin = client(app, headers)
    const { rooms } = await admin.call(root)
    assert.deepEqual(rooms[0].last, items.at(-1))
    assert.equal(rooms[0].owner, items[0].sender)
    assert.equal(rooms.find(r => r.id === group.id).owner, dev)
    const file = await admin.call(project + '/files/' + items[0].id)
    assert.equal(await file.text(), '记录')
  } finally {
    await app.close()
  }
})

test('SQLite chat: upgrading legacy groups does not invent an owner', async (t) => {
  const { filename, headers, group } = await saved(t)
  const db = new DatabaseSync(filename + '.team')
  try {
    db.exec('ALTER TABLE chat_rooms DROP COLUMN owner')
  } finally {
    db.close()
  }
  const app = await startService({ filename, port: 0 })
  try {
    const admin = client(app, headers)
    await admin.call(root + '/' + group.id + '/messages', form('first', { text: '旧群消息' }))
    const { rooms } = await admin.call(root)
    assert.equal(rooms.find(r => r.id === group.id).owner, undefined)
    assert.equal(rooms.find(r => r.kind === 'project').owner, Number(headers['X-Sib-Actor']))
  } finally {
    await app.close()
  }
})

test('SQLite chat migration verifies the full PostgreSQL history and receipts', isolated, async (t) => {
  const { filename, items, group, dev } = await saved(t)
  const { url } = await temporaryCluster(t)
  const source = { filename: filename + '.team', url }
  const counts = await migrateTeam({ ...source, importing: true })
  assert.equal(counts.chat_rooms, 2)
  assert.equal(counts.chat_members, 4)
  assert.equal(counts.chat_messages, 56)
  assert.equal(counts.chat_attachments, 2)
  assert.deepEqual(await migrateTeam(source), counts)
  const app = await startService({ port: 0, filename: ':memory:', teamPostgresUrl: url })
  try {
    const admin = client(app)
    const { member } = await admin.call('auth/login', { login: 'admin', password })
    admin.headers['X-Sib-Actor'] = String(member)
    assert.equal((await admin.call(root)).rooms.find(r => r.id === group.id).owner, dev)
    const messages = project + '/messages'
    const around = await admin.call(messages + '?around=' + items[27].id)
    assert.deepEqual(around.messages, items.slice(2, 53))
    assert.equal(await (await admin.call(project + '/files/' + items[0].id)).text(), '记录')
    const sent = await admin.call(messages, form('migrated', { text: '迁移后' }))
    assert.equal(sent.id, items.at(-1).id + 1)
  } finally {
    await app.close()
  }
})
